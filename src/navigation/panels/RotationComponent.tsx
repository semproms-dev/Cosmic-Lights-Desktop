import { Slider, Stack, Title } from "@mantine/core";
import { useRef } from "react";
import { horizonCrop } from "../../editor/horizonCrop";
import type { CropRegion } from "../../editor/image";
import { useTranslation } from "react-i18next";
import { useEditor } from "../../editor/editorContext";

export function RotationComponent() {
    const { t } = useTranslation(['common']);
    const {image, isDenoising, setRotationAngle, angle, commit, cropRegion, setCrop, orientation, geometry} = useEditor();
    // All ticks in one gesture use the initial crop: never repeatedly shrink
    // the already cropped result while dragging back and forth.
    const gesture = useRef<{ crop: CropRegion | null; image: typeof image } | null>(null);
    const rotate = (value: number) => {
      if (image === null || isDenoising) return;
      if (gesture.current === null || gesture.current.image !== image) {
        gesture.current = { crop: cropRegion, image };
      }
      setRotationAngle(value);
      setCrop(horizonCrop(gesture.current.crop, image.width, image.height,
        { ...orientation, angleDeg: value }, geometry));
    };
    const finish = (value: number) => {
      rotate(value);
      commit();
      gesture.current = null;
    };
    return (
        <Stack>
            <Title order={5}>{t('masks.rotation')}</Title>
            <Slider
              style={{flex: 1}}
              disabled={image === null || isDenoising}
              value={angle}
              onChange={rotate}
              onChangeEnd={finish}
              min={-45} max={45} step={0.1}
              thumbLabel={t('masks.rotation')}
            />
          </Stack>
    )
}
