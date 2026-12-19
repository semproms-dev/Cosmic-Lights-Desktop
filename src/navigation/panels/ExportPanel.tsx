import { useState } from 'react';
import { Button, SegmentedControl, Stack, Text, Title, Checkbox, Alert } from '@mantine/core';
import { IconCheck, IconInfoCircle } from '@tabler/icons-react';
import { ControlSlider } from '../../components/sliders/elements/ControlSlider';
import { useEditor } from '../../editor/editorContext';
import { WebGLRenderer } from '../../editor/gl/renderer';
import { compileCurveTexture } from '../../editor/curvesMath';
import { toRenderAdjustments } from '../../editor/renderAdjustments';
import { logger } from '../../logger';
import { FORMAT_CAPS, type ExportFormat } from '../../editor/exportFormats';
import { notifications } from '@mantine/notifications';
import {
  exportDimensions,
  exportExtension,
  exportFileName,
  normalizeQuality,
} from '../../editor/export';
import { buildExifDict, insertExif } from '../../editor/exif';
import { randomId, useListState } from '@mantine/hooks';
import { useTranslation } from 'react-i18next';
import { isTauri } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { usePreferences } from '../../preferences/PreferencesProvider';
import { GREY_COLOUR_DARK, GREY_COLOUR_LIGHT } from '../../utils';

const availableFormats = Object.values(FORMAT_CAPS).filter(
  (f) => f.encoder === 'native' && f.isAvailable === true
);

interface exportMetadata {
  id: 'all' | 'gps';
  labelKey: string;
  checked: boolean;
  key: string;
}

const checkBoxValues: exportMetadata[] = [
  // Privacy default: embed camera metadata, but not the GPS location.
  {id:'gps', labelKey: 'export.includeGps', checked: false, key: randomId()},
  {id: 'all', labelKey: 'export.includeCamera', checked: true, key: randomId()}
]

/** Read a Blob as a data URL — piexif operates on data URLs / binary strings. */
const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Embed an EXIF dict into a JPEG blob, returning a new blob with the metadata. */
const embedExif = async (
  blob: Blob,
  dict: ReturnType<typeof buildExifDict>,
): Promise<Blob> => {
  const dataUrl = await blobToDataUrl(blob);
  const withExif = insertExif(dataUrl, dict);
  return (await fetch(withExif)).blob();
};

export function ExportPanel() {
  const { t } = useTranslation(['common']);
  const { image, adjustments, curves, cropRegion, masks, maskAlphas, orientation, geometry } = useEditor();
  const {preferences} = usePreferences();
  const [format, setFormat] = useState('JPEG');
  const [quality, setQuality] = useState(90);
  const [loading, setLoading] = useState(false);
  const [exportError, setExportError] = useState(false);

  const desktop = isTauri();
  const supported = !desktop && typeof window !== 'undefined' &&
                    window.isSecureContext &&
                    typeof window.showSaveFilePicker === 'function';

  const currentFormat = availableFormats.find((f) => f.format === format);
  const [values, handlers] = useListState(checkBoxValues);
  const allChecked = values.every((value) => value.checked);
  const indeterminate = values.some((value) => value.checked) && !allChecked;
  const includeMetadata = values.find((v) => v.id === 'all')?.checked ?? false;
  const includeGPS = values.find((v) => v.id === 'gps')?.checked ?? false;

  const formatKey = format.toLowerCase() as ExportFormat;

  const renderImage = async (): Promise<Blob | null> => {
    if (!image) return null;

    const caps = FORMAT_CAPS[formatKey];
    if (!caps || !caps.isAvailable || caps.encoder !== 'native') {
      logger.error(`Export: ${format} is not yet supported`);
      return null;
    }

    // Size the output to the frame as displayed — the crop (rounded, since a
    // drag leaves sub-pixel sizes) or the full image, with the axes swapped on
    // an odd turn. Passing these same dimensions to render() makes the canvas
    // aspect match the displayed aspect, so the letterbox scale collapses to
    // identity: the frame fills the output with no bars, at native resolution.
    const { width: outWidth, height: outHeight } = exportDimensions(
      cropRegion,
      image.width,
      image.height,
      orientation,
    );

    const canvas = document.createElement('canvas');
    canvas.width = outWidth;
    canvas.height = outHeight;
    const gl = canvas.getContext('webgl2');
    if (!gl) throw new Error('WebGL2 not available');

    const renderer = new WebGLRenderer(gl);
    renderer.uploadImage(image.bitmap, image.noise);
    // The export is never interactive, so it always gets the slow denoise. A
    // file the user is going to keep should not carry the compromises the
    // preview makes to stay at 60 fps.
    //
    // And it must NOT be spread over frames: this renders once and reads the
    // pixels straight back, so a progressive pass would export the first slice
    // of the work rather than the finished result.
    renderer.setDenoiseQuality('quality', false);
    renderer.uploadCurves(compileCurveTexture(curves));
    renderer.setCrop(cropRegion, image.width, image.height);
    renderer.setOrientation(orientation);
    // The third consumer of the UV transform, and the one that has already been
    // forgotten once (the first rotation shipped with an unrotated export).
    // exportDimensions needs no geometry of its own: the geometry moves the
    // picture inside the frame, never the frame itself.
    renderer.setGeometry(geometry);
    renderer.render(
      toRenderAdjustments(adjustments),
      masks,
      maskAlphas.current,
      null, // no editing overlay in the exported image
      outWidth,
      outHeight,
    );

    try {
      const qualityNorm = normalizeQuality(quality);
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('Canvas toBlob failed'))),
          caps.mime,
          caps.hasQuality ? qualityNorm : undefined,
        );
      });
    } finally {
      renderer.dispose();
    }
  };

  const handleExport = async () => {
    if (!image) return;

    const caps = FORMAT_CAPS[formatKey];
    if (!caps) return;
    const extension = exportExtension(formatKey);
    const defaultPath = exportFileName('export', formatKey);

    setLoading(true);
    setExportError(false);
    try {
      let destination: string | null = null;
      let handle: FileSystemFileHandle | null = null;
      if (desktop) {
        destination = await save({
          defaultPath,
          filters: [{ name: t('export.imageType', { format: caps.format }), extensions: [extension] }],
        });
        if (!destination) return;
      } else if (supported) {
        handle = await window.showSaveFilePicker({
          suggestedName: defaultPath,
          types: [{
            description: t('export.imageType', { format: caps.format }),
            accept: caps.mime ? { [caps.mime]: [`.${extension}`] } : {},
          }],
        });
      }
      const blob = await renderImage();
      if (!blob) throw new Error('Image rendering failed');
      let out = blob;
      // JPEG is the only native format with an EXIF container; when the user
      // opted into metadata, rebuild it from the source RAW and embed it (the
      // canvas re-encode dropped all of it). Every other case saves as-is.
      // `image.metadata` is null when the source was already developed (a JPEG
      // opened straight from disk): there is no camera block to rebuild, so the
      // export just carries none.
      if (formatKey === 'jpeg' && includeMetadata && image.metadata !== null) {
        const dict = buildExifDict(image.metadata, { includeMetadata, includeGPS });
        out = await embedExif(out, dict);
      }
      const pathLength = destination?.split("/").length;
      const fileName = pathLength ? exportFileName(destination?.split("/")[pathLength - 1] || 'export', formatKey) : 'export.jpg';

      if (destination) {
        await writeFile(destination, new Uint8Array(await out.arrayBuffer()));
      } else if (handle) {
        const writable = await handle.createWritable();
        await writable.write(out);
        await writable.close();
      } else {
        const url = URL.createObjectURL(out);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      notifications.show({
        color: 'green',
        icon: <IconCheck size={22} stroke={3} />,
        title: (
          <Text fw={600} style={{ fontSize: preferences.fontSize + 1 }}>
            {t('export.successTitle')}
          </Text>
        ),
        message: (
          <Text fw={600} style={{ fontSize: preferences.fontSize }}>
            {t('export.successMessage', { fileName })}
          </Text>
        ),
        position: 'top-center',
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      logger.error('Export failed', err);
      setExportError(true);
    } finally {
      setLoading(false);
    }

  };

  return (
    <Stack gap="md">
      <Title order={5}>{t('export.title')}</Title>
      <Stack gap={4}>
        <Text size="sm">{t('export.format')}</Text>
        <SegmentedControl
          fullWidth
          value={format}
          onChange={setFormat}
          orientation='vertical'
          data={availableFormats.map((f) => ({ value: f.format, label: f.format }))}
        />
        {/* No camera block to offer when the source was a plain JPEG: the
            checkboxes would promise metadata the export cannot carry. */}
        {currentFormat && currentFormat.hasMetadata && image?.metadata != null && (
          <>
            <Text size='sm'>{t('export.metadata')}</Text>
            <Checkbox
              checked={allChecked}
              indeterminate={indeterminate}
              label={t('export.includeMetadata')}
              onChange={() => {
                // Drive every item to a single target so mixed state syncs:
                // all-checked → clear all, otherwise → check all.
                const next = !allChecked;
                handlers.setState((current) =>
                  current.map((value) => ({ ...value, checked: next }))
                )
              }}
            />
            {values.map((value, index) => (
              <Checkbox
                mt={'xs'}
                ml={33}
                label={t(value.labelKey)}
                key={value.key}
                checked={value.checked}
                onChange={(event) => handlers.setItemProp(index, 'checked', event.currentTarget.checked)}
              />
            ))}
          </>
        )}

      </Stack>
      {currentFormat && currentFormat.hasQuality &&
        <ControlSlider
        label={t('export.quality')}
        value={quality}
        min={0}
        max={100}
        step={1}
        onChange={setQuality}
      />
      }
      <Button color={preferences.appearance === 'light' ? GREY_COLOUR_LIGHT : GREY_COLOUR_DARK} c={preferences.appearance === 'light' ? undefined : 'white'} onClick={handleExport} disabled={!image} loading={loading}>{t('export.exportImage')}</Button>
      {exportError && <Alert color="red">{t('export.error')}</Alert>}
      {!desktop && !supported && (
        <Alert icon={<IconInfoCircle />} title={t('export.downloadsFolder')} color="info">
          {t('export.downloadsMessage')}
        </Alert>
      )}
    </Stack>
  );
}
