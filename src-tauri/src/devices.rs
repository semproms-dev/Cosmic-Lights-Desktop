//! USB identity discovery. PTP/MTP GetDeviceInfo is read-only and needs no session.
//! Never detach kernel drivers, change configurations, or probe arbitrary vendor
//! interfaces: devices already in use keep their USB identity as a fallback.
use rusb::{Device, DeviceHandle, Direction, GlobalContext, TransferType};
use serde::Serialize;
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub(crate) static USB_ACCESS: Mutex<()> = Mutex::new(());
const QUERY_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_CONTAINER: usize = 256 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceKind {
    Camera,
    Video,
    Mobile,
    Media,
    Unknown,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsbDeviceInfo {
    bus: u8,
    address: u8,
    vendor_id: u16,
    product_id: u16,
    is_camera: bool,
    kind: DeviceKind,
    manufacturer: Option<String>,
    product: Option<String>,
    model: Option<String>,
    /// Origin of the displayed model, not a guarantee of a commercial name.
    model_source: Option<&'static str>,
}

#[tauri::command]
pub async fn list_usb_devices() -> Result<Vec<UsbDeviceInfo>, String> {
    tauri::async_runtime::spawn_blocking(discover)
        .await
        .map_err(|error| error.to_string())?
}

fn discover() -> Result<Vec<UsbDeviceInfo>, String> {
    // Two open import dialogs must not send competing transactions.
    let _guard = USB_ACCESS.try_lock().map_err(|_| {
        "USB camera access is busy; try again after the current operation finishes".to_string()
    })?;
    let devices = rusb::devices().map_err(|error| error.to_string())?;
    let catalog = crate::device_catalog::CameraCatalog::load();
    let mut result = Vec::new();
    for device in devices.iter() {
        let Ok(desc) = device.device_descriptor() else {
            // A disconnected or unreadable peripheral must not hide the rest.
            continue;
        };
        let mut imaging = false;
        let mut video = false;
        let mut android = false;
        for index in 0..desc.num_configurations() {
            let Ok(config) = device.config_descriptor(index) else {
                continue;
            };
            for interface in config.interfaces() {
                for alt in interface.descriptors() {
                    imaging |= is_ptp(alt.class_code(), alt.sub_class_code(), alt.protocol_code());
                    video |= alt.class_code() == 0x0e;
                    android |= (alt.class_code(), alt.sub_class_code(), alt.protocol_code())
                        == (0xff, 0x42, 0x01); // Android Debug Bridge, not queried.
                }
            }
        }
        let handle = device.open().ok();
        let mtp = if let (Ok(config), Some(handle)) =
            (device.active_config_descriptor(), handle.as_ref())
        {
            config
                .interfaces()
                .any(|interface| interface.descriptors().any(|alt| named_mtp(&alt, handle)))
        } else {
            false
        };
        let mut manufacturer = None;
        let mut product = None;
        let mut serial = None;
        if let Some(handle) = &handle {
            let timeout = Duration::from_millis(200);
            if let Some(lang) = handle
                .read_languages(timeout)
                .ok()
                .and_then(|langs| langs.first().copied())
            {
                manufacturer = handle
                    .read_manufacturer_string(lang, &desc, timeout)
                    .ok()
                    .and_then(clean);
                product = handle
                    .read_product_string(lang, &desc, timeout)
                    .ok()
                    .and_then(clean);
                serial = handle
                    .read_serial_number_string(lang, &desc, timeout)
                    .ok()
                    .and_then(clean);
            }
        }
        // On Linux these cached descriptors remain available without permission
        // to open /dev/bus/usb. Match bus/address, never just VID/PID.
        if let Some(cached) = linux_identity(device.bus_number(), device.address()) {
            manufacturer = manufacturer.or(cached.0);
            product = product.or(cached.1);
            serial = serial.or(cached.2);
        }
        let mut model = product.clone();
        let mut source = model.as_ref().map(|_| "usb");
        let mut kind = initial_kind(android, imaging, mtp, video, product.as_deref());
        if (imaging || mtp) && kind != DeviceKind::Camera {
            if let Some(identity) = handle
                .as_ref()
                .and_then(|handle| query_ptp(&device, handle))
            {
                kind = classify_identity(kind, &identity);
                if let Some(name) = clean(identity.manufacturer) {
                    manufacturer = Some(name);
                }
                if let Some(name) = clean(identity.model) {
                    model = Some(name);
                    source = Some(if identity.is_mtp { "mtp" } else { "ptp" });
                }
            }
        }
        // USB serials identify the specific Apple device; never query the first
        // phone implicitly, or one phone could inherit another phone's model.
        if desc.vendor_id() == 0x05ac {
            if let Some(apple_model) = serial.as_deref().and_then(apple_model) {
                if apple_model.starts_with("iPhone")
                    || apple_model.starts_with("iPad")
                    || apple_model.starts_with("iPod")
                {
                    kind = DeviceKind::Mobile;
                    manufacturer = Some("Apple".into());
                    model = Some(apple_model);
                    source = Some("ios");
                }
            }
        }
        if kind == DeviceKind::Camera && matches!(source, None | Some("usb")) {
            if let Some(name) = catalog.model(desc.vendor_id(), desc.product_id()) {
                model = Some(name);
                source = Some("catalog");
            }
        }
        result.push(UsbDeviceInfo {
            bus: device.bus_number(),
            address: device.address(),
            vendor_id: desc.vendor_id(),
            product_id: desc.product_id(),
            is_camera: kind == DeviceKind::Camera,
            kind,
            manufacturer,
            product,
            model,
            model_source: source,
        });
    }
    Ok(result)
}

fn clean(value: String) -> Option<String> {
    let value = value.trim_matches(|c: char| c.is_whitespace() || c == '\0');
    (!value.is_empty()).then(|| value.to_string())
}

fn mobile_name(name: Option<&str>) -> bool {
    let name = name.unwrap_or_default().to_ascii_lowercase();
    [
        "iphone",
        "ipad",
        "ipod",
        "android",
        "galaxy",
        "pixel",
        "nexus",
        "smartphone",
    ]
    .iter()
    .any(|token| name.contains(token))
}

fn is_ptp(class: u8, subclass: u8, protocol: u8) -> bool {
    (class, subclass, protocol) == (0x06, 0x01, 0x01)
}

fn initial_kind(
    android: bool,
    imaging: bool,
    mtp: bool,
    video: bool,
    product: Option<&str>,
) -> DeviceKind {
    if android || mobile_name(product) {
        DeviceKind::Mobile
    } else if imaging {
        // A still-image interface is enough to offer a camera even when it is
        // busy or permission prevents GetDeviceInfo. Identity enrichment must
        // not be required for discovery. Video-only webcams remain separate.
        DeviceKind::Camera
    } else if mtp {
        DeviceKind::Media
    } else if video {
        DeviceKind::Video
    } else {
        DeviceKind::Unknown
    }
}

fn named_mtp(alt: &rusb::InterfaceDescriptor<'_>, handle: &DeviceHandle<GlobalContext>) -> bool {
    // Some phones expose MTP as vendor-specific rather than USB class 6.
    // Only probe it when the interface explicitly identifies itself as MTP.
    if alt.class_code() != 0xff {
        return false;
    }
    alt.description_string_index()
        .and_then(|index| handle.read_string_descriptor_ascii(index).ok())
        .is_some_and(|name| {
            matches!(
                name.trim().to_ascii_lowercase().as_str(),
                "mtp" | "mtp interface" | "media transfer protocol"
            )
        })
}

#[derive(Debug)]
struct PtpIdentity {
    manufacturer: String,
    model: String,
    extension: String,
    is_mtp: bool,
}

fn classify_identity(previous: DeviceKind, identity: &PtpIdentity) -> DeviceKind {
    if previous == DeviceKind::Mobile
        || mobile_name(Some(&identity.model))
        || identity.extension.to_ascii_lowercase().contains("android")
    {
        DeviceKind::Mobile
    } else if identity.is_mtp {
        // MTP also serves music players; do not label them as smartphones.
        DeviceKind::Media
    } else {
        DeviceKind::Camera
    }
}

fn query_ptp(
    device: &Device<GlobalContext>,
    handle: &DeviceHandle<GlobalContext>,
) -> Option<PtpIdentity> {
    let config = device.active_config_descriptor().ok()?;
    for interface in config.interfaces() {
        for alt in interface.descriptors() {
            if alt.setting_number() != 0
                || !(is_ptp(alt.class_code(), alt.sub_class_code(), alt.protocol_code())
                    || named_mtp(&alt, handle))
            {
                continue;
            }
            let input = alt.endpoint_descriptors().find(|ep| {
                ep.transfer_type() == TransferType::Bulk && ep.direction() == Direction::In
            })?;
            let output = alt.endpoint_descriptors().find(|ep| {
                ep.transfer_type() == TransferType::Bulk && ep.direction() == Direction::Out
            })?;
            handle.claim_interface(alt.interface_number()).ok()?;
            let identity = get_device_info(handle, input.address(), output.address());
            let _ = handle.release_interface(alt.interface_number());
            return identity;
        }
    }
    None
}

fn get_device_info(
    handle: &DeviceHandle<GlobalContext>,
    input: u8,
    output: u8,
) -> Option<PtpIdentity> {
    let deadline = Instant::now() + QUERY_TIMEOUT;
    // USB PTP command container: length=12, command=1, GetDeviceInfo=0x1001,
    // transaction=0 (outside a session). No OpenSession or device writes.
    let command = [12, 0, 0, 0, 1, 0, 1, 16, 0, 0, 0, 0];
    if handle.write_bulk(output, &command, QUERY_TIMEOUT).ok()? != command.len() {
        return None;
    }
    let mut pending = Vec::new();
    let data = read_container(handle, input, &mut pending, deadline)?;
    if container_header(&data)? != (2, 0x1001, 0) {
        return None;
    }
    // Always consume the response so a subsequent client sees a clean stream.
    let response = read_container(handle, input, &mut pending, deadline)?;
    if container_header(&response)? != (3, 0x2001, 0) {
        return None;
    }
    parse_device_info(&data[12..])
}

fn container_header(bytes: &[u8]) -> Option<(u16, u16, u32)> {
    Some((
        u16::from_le_bytes(bytes.get(4..6)?.try_into().ok()?),
        u16::from_le_bytes(bytes.get(6..8)?.try_into().ok()?),
        u32::from_le_bytes(bytes.get(8..12)?.try_into().ok()?),
    ))
}

fn read_container(
    handle: &DeviceHandle<GlobalContext>,
    endpoint: u8,
    pending: &mut Vec<u8>,
    deadline: Instant,
) -> Option<Vec<u8>> {
    loop {
        if pending.len() >= 4 {
            let length = u32::from_le_bytes(pending[..4].try_into().ok()?) as usize;
            if !(12..=MAX_CONTAINER).contains(&length) {
                return None;
            }
            if pending.len() >= length {
                return Some(pending.drain(..length).collect());
            }
        }
        let timeout = deadline.checked_duration_since(Instant::now())?;
        if timeout.is_zero() {
            return None;
        }
        let mut chunk = [0; 16384];
        let count = handle.read_bulk(endpoint, &mut chunk, timeout).ok()?;
        if pending.len() + count > MAX_CONTAINER + chunk.len() {
            return None;
        }
        pending.extend_from_slice(&chunk[..count]);
    }
}

/// Bounds-checked decoder for the standard PTP/MTP DeviceInfo dataset.
fn parse_device_info(bytes: &[u8]) -> Option<PtpIdentity> {
    let mut reader = Dataset { bytes, offset: 0 };
    reader.take(2)?; // StandardVersion
    let vendor_extension = reader.u32()?;
    reader.take(2)?; // VendorExtensionVersion
    let extension = reader.string()?;
    reader.take(2)?; // FunctionalMode
    for _ in 0..5 {
        // operations, events, properties, capture and image formats
        let count = usize::try_from(reader.u32()?).ok()?;
        reader.take(count.checked_mul(2)?)?;
    }
    let manufacturer = reader.string()?;
    let model = reader.string()?;
    Some(PtpIdentity {
        manufacturer,
        model,
        is_mtp: vendor_extension == 6 || extension.to_ascii_lowercase().contains("mtp"),
        extension,
    })
}

struct Dataset<'a> {
    bytes: &'a [u8],
    offset: usize,
}
impl<'a> Dataset<'a> {
    fn take(&mut self, length: usize) -> Option<&'a [u8]> {
        let end = self.offset.checked_add(length)?;
        let result = self.bytes.get(self.offset..end)?;
        self.offset = end;
        Some(result)
    }
    fn u32(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }
    fn string(&mut self) -> Option<String> {
        let count = usize::from(*self.take(1)?.first()?);
        if count == 0 {
            return Some(String::new());
        }
        let chars: Vec<u16> = self
            .take(count * 2)?
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        if chars.last() != Some(&0) {
            return None;
        }
        String::from_utf16(&chars[..count - 1]).ok()
    }
}

type CachedIdentity = (Option<String>, Option<String>, Option<String>);
#[cfg(target_os = "linux")]
fn linux_identity(bus: u8, address: u8) -> Option<CachedIdentity> {
    use std::fs;
    for entry in fs::read_dir("/sys/bus/usb/devices").ok()?.flatten() {
        let path = entry.path();
        let number = |name| {
            fs::read_to_string(path.join(name))
                .ok()?
                .trim()
                .parse::<u8>()
                .ok()
        };
        if number("busnum") != Some(bus) || number("devnum") != Some(address) {
            continue;
        }
        let text = |name| fs::read_to_string(path.join(name)).ok().and_then(clean);
        return Some((text("manufacturer"), text("product"), text("serial")));
    }
    None
}
#[cfg(not(target_os = "linux"))]
fn linux_identity(_: u8, _: u8) -> Option<CachedIdentity> {
    None
}

fn apple_model(serial: &str) -> Option<String> {
    let udid = apple_udid(serial)?;
    // Optional libimobiledevice utility. Simple mode avoids automatic pairing.
    let mut child = Command::new("ideviceinfo")
        .args(["--simple", "--udid", &udid, "--key", "ProductType"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let deadline = Instant::now() + QUERY_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let mut output = String::new();
                child
                    .stdout
                    .take()?
                    .take(4096)
                    .read_to_string(&mut output)
                    .ok()?;
                return clean(output);
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

fn apple_udid(serial: &str) -> Option<String> {
    let compact = serial.replace('-', "");
    if !compact.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    match compact.len() {
        24 => Some(format!("{}-{}", &compact[..8], &compact[8..])),
        40 => Some(compact),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn still_image_camera_survives_unavailable_identity_but_webcam_is_separate() {
        // Connected Canon: class 06/01/01, USB name is generic. This is the
        // fallback used when opening/claiming/querying the device fails.
        let canon = initial_kind(
            false,
            is_ptp(0x06, 0x01, 0x01),
            false,
            false,
            Some("Canon Digital Camera"),
        );
        assert_eq!(canon, DeviceKind::Camera);
        assert_eq!(
            initial_kind(false, false, false, true, Some("ASUS FHD webcam")),
            DeviceKind::Video
        );
        assert_eq!(
            initial_kind(false, true, false, true, None),
            DeviceKind::Camera
        );
        assert_eq!(
            initial_kind(true, true, false, false, None),
            DeviceKind::Mobile
        );
        assert_eq!(
            initial_kind(false, false, true, false, None),
            DeviceKind::Media
        );
    }

    fn string(bytes: &mut Vec<u8>, value: &str) {
        let chars: Vec<u16> = value.encode_utf16().chain([0]).collect();
        bytes.push(chars.len() as u8);
        for ch in chars {
            bytes.extend(ch.to_le_bytes());
        }
    }

    fn dataset(extension: &str, model: &str) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend(100u16.to_le_bytes());
        bytes.extend(6u32.to_le_bytes());
        bytes.extend(100u16.to_le_bytes());
        string(&mut bytes, extension);
        bytes.extend(0u16.to_le_bytes());
        for _ in 0..5 {
            bytes.extend(2u32.to_le_bytes());
            bytes.extend(0x1001u16.to_le_bytes());
            bytes.extend(0x1002u16.to_le_bytes());
        }
        string(&mut bytes, "Fabricant 日本");
        string(&mut bytes, model);
        bytes
    }

    #[test]
    fn decodes_unicode_identity_after_variable_arrays() {
        let parsed =
            parse_device_info(&dataset("microsoft.com: 1.0; android.com: 1.0;", "Pixel 8"))
                .unwrap();
        assert_eq!(parsed.manufacturer, "Fabricant 日本");
        assert_eq!(parsed.model, "Pixel 8");
        assert!(parsed.is_mtp);
        assert_eq!(
            classify_identity(DeviceKind::Media, &parsed),
            DeviceKind::Mobile
        );
    }

    #[test]
    fn rejects_every_truncation_and_oversized_array() {
        let bytes = dataset("MTP", "Model");
        for end in 0..bytes.len() {
            assert!(
                parse_device_info(&bytes[..end]).is_none(),
                "accepted prefix {end}"
            );
        }
        let mut malformed = vec![0; 11]; // fixed header, empty extension, mode
        malformed.extend(u32::MAX.to_le_bytes());
        assert!(parse_device_info(&malformed).is_none());
    }

    #[test]
    fn mtp_is_not_proof_of_a_phone() {
        let identity = PtpIdentity {
            manufacturer: "Vendor".into(),
            model: "Music player".into(),
            extension: "MTP".into(),
            is_mtp: true,
        };
        assert_eq!(
            classify_identity(DeviceKind::Media, &identity),
            DeviceKind::Media
        );
        assert_eq!(
            classify_identity(DeviceKind::Mobile, &identity),
            DeviceKind::Mobile
        );
        let camera = PtpIdentity {
            is_mtp: false,
            ..identity
        };
        assert_eq!(
            classify_identity(DeviceKind::Media, &camera),
            DeviceKind::Camera
        );
    }

    #[test]
    fn normalizes_only_valid_apple_identifiers() {
        assert_eq!(
            apple_udid("000081100001234567890ABC").as_deref(),
            Some("00008110-0001234567890ABC")
        );
        assert_eq!(
            apple_udid("00008110-0001234567890ABC").as_deref(),
            Some("00008110-0001234567890ABC")
        );
        assert!(apple_udid("not-a-device").is_none());
        assert!(apple_udid("0").is_none());
    }
}
