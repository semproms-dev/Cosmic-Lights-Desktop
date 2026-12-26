//! Optional local camera catalogue. No network lookup and no hardcoded models.
//! libgphoto2's generated hwdb records associate a camera name with USB VID/PID.
use std::collections::{BTreeSet, HashMap};

#[derive(Default)]
pub(crate) struct CameraCatalog {
    models: HashMap<(u16, u16), BTreeSet<String>>,
}

impl CameraCatalog {
    pub(crate) fn load() -> Self {
        let mut catalog = Self::default();
        #[cfg(target_os = "linux")]
        {
            // Distribution/package versions use different filenames. /lib can
            // alias /usr/lib; BTreeSet deduplicates aliases and model names.
            for directory in [
                "/etc/udev/hwdb.d",
                "/usr/lib/udev/hwdb.d",
                "/lib/udev/hwdb.d",
            ] {
                let Ok(entries) = std::fs::read_dir(directory) else {
                    continue;
                };
                for entry in entries.flatten() {
                    let filename = entry.file_name();
                    let filename = filename.to_string_lossy();
                    if !filename.contains("libgphoto2") || !filename.ends_with(".hwdb") {
                        continue;
                    }
                    if let Ok(text) = std::fs::read_to_string(entry.path()) {
                        catalog.add_hwdb(&text);
                    }
                }
            }
        }
        catalog
    }

    fn add_hwdb(&mut self, text: &str) {
        // Only accept complete camera records with an exact vendor/product
        // match. Never turn a vendor-wide/wildcard rule into a specific model.
        let normalized = text.replace("\r\n", "\n");
        for block in normalized.split("\n\n") {
            if !block.lines().any(|line| line.trim() == "ID_GPHOTO2=1") {
                continue;
            }
            let Some(name) = block
                .lines()
                .filter_map(|line| line.trim().strip_prefix("# "))
                .last()
            else {
                continue;
            };
            if name.trim().is_empty() {
                continue;
            }
            for line in block.lines() {
                let Some(ids) = exact_usb_ids(line.trim()) else {
                    continue;
                };
                self.models
                    .entry(ids)
                    .or_default()
                    .insert(name.trim().to_string());
            }
        }
    }

    pub(crate) fn model(&self, vendor: u16, product: u16) -> Option<String> {
        let names = self.models.get(&(vendor, product))?;
        // Some IDs have regional aliases or several possible models. Preserve
        // those alternatives instead of selecting an arbitrary exact model.
        Some(names.iter().cloned().collect::<Vec<_>>().join(" / "))
    }
}

fn exact_usb_ids(rule: &str) -> Option<(u16, u16)> {
    let ids = rule.strip_prefix("usb:v")?.strip_suffix('*')?;
    if ids.len() != 9 || ids.as_bytes()[4] != b'p' {
        return None;
    }
    let vendor = ids.get(..4)?;
    let product = ids.get(5..)?;
    Some((
        u16::from_str_radix(vendor, 16).ok()?,
        u16::from_str_radix(product, 16).ok()?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn camera_catalog_resolves_exact_id_without_usb_access() {
        let mut catalog = CameraCatalog::default();
        catalog.add_hwdb("# Canon EOS R5\nusb:v04A9p32F4*\n GPHOTO2_DRIVER=PTP\n ID_GPHOTO2=1\n\n# Different camera\nusb:v04A9p32F5*\n ID_GPHOTO2=1\n");
        assert_eq!(
            catalog.model(0x04a9, 0x32f4).as_deref(),
            Some("Canon EOS R5")
        );
        assert!(catalog.model(0x04a9, 0xffff).is_none());
        assert!(catalog.model(0xffff, 0x32f4).is_none());
    }

    #[test]
    fn aliases_are_preserved_and_duplicates_removed() {
        let mut catalog = CameraCatalog::default();
        for name in ["Model A", "Model B", "Model A"] {
            catalog.add_hwdb(&format!("# {name}\nusb:v1234p5678*\n ID_GPHOTO2=1\n"));
        }
        assert_eq!(
            catalog.model(0x1234, 0x5678).as_deref(),
            Some("Model A / Model B")
        );
    }

    #[test]
    fn ignores_wildcards_missing_names_and_non_camera_records() {
        let mut catalog = CameraCatalog::default();
        catalog.add_hwdb("# Entire vendor\nusb:v1234p*\n ID_GPHOTO2=1\n\n# Unrelated\nusb:v1234p5678*\n SOME_PROPERTY=1\n\nusb:v1111p2222*\n ID_GPHOTO2=1\n");
        assert!(catalog.models.is_empty());
    }
}
