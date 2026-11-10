import { Group, Stack, Text } from '@mantine/core';
import { IconBuildingFactory2, IconCalendarTime, IconCamera, IconPhoto } from '@tabler/icons-react';
import { formatAperture, formatShutterSpeed } from '../../utils';
import { MdOutlineShutterSpeed } from "react-icons/md";
import { IoAperture } from "react-icons/io5";
import { AiFillVideoCamera } from "react-icons/ai";
import { BiSolidCameraPlus } from "react-icons/bi";
import { SiLens } from "react-icons/si";
import { useTranslation } from 'react-i18next';

/** Read-only file and camera metadata for the currently loaded photo. */
export function InfoPanel() {

  const { t } = useTranslation(['common']);
  const loaded = true;
  const fileName = 'Example';
  const captureTime = '15/05/2015';
  const camera_make = 'Canon';
  const camera_model = 'R5';
  const aperture = 5;
  const focal_len = 500;
  const iso_speed = 200;
  const shutter = 1/200;
  const lens = {Lens: 500};


  return (
    <Stack gap="xs">
      {loaded ? (
        <Stack>
          <Group wrap="nowrap">
            <IconPhoto size={18} stroke={1.8} aria-hidden="true" />
            <Text fw={700}>{t('info.file')}</Text>
            <Text>{fileName ?? '-'}</Text>
          </Group>
          <Group wrap="nowrap">
            <IconCalendarTime size={18} stroke={1.8} aria-hidden="true" />
            <Text fw={700}>{t('info.captureDate')}</Text>
            <Text>{captureTime}</Text>
          </Group>
          <Group wrap="nowrap">
            <IconBuildingFactory2 size={18} stroke={1.8} aria-hidden="true" />
            <Text fw={700}>{t('info.brand')}</Text>
            <Text>{camera_make || '-'}</Text>
          </Group>
          <Group wrap="nowrap">
            <IconCamera size={18} stroke={1.8} aria-hidden="true" />
            <Text fw={700}>{t('info.model')}</Text>
            <Text>{camera_model || '-'}</Text>
          </Group>
          <Group wrap="nowrap">
            <IoAperture/>
            <Text fw={700}>{t('info.aperture')}</Text>
            <Text>{aperture ? formatAperture(aperture) : '-'}</Text>
          </Group>
          <Group wrap="nowrap">
            <AiFillVideoCamera/>
            <Text fw={700}>{t('info.focalLength')}</Text>
            <Text>{focal_len ? `${focal_len}mm` : '-'}</Text>
          </Group>
          <Group wrap="nowrap">
            <BiSolidCameraPlus/>
            <Text fw={700}>{t('info.iso')}</Text>
            <Text>{iso_speed || '-'}</Text>
          </Group>
          <Group wrap="nowrap">
            <MdOutlineShutterSpeed />
            <Text fw={700}>{t('info.shutter')}</Text>
            <Text>{shutter ? formatShutterSpeed(shutter) : '-'}</Text>
          </Group>
          <Group wrap="nowrap">
            <SiLens/>
            <Text fw={700}>{t('info.lens')}</Text>
            <Text>{lens?.Lens || '-'}</Text>
          </Group>
        </Stack>
      ) : (
        <Text size="sm" c="dimmed">
          {t('info.empty')}
        </Text>
      )}
    </Stack>
  );
}
