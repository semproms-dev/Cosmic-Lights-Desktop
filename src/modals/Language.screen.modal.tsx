import { Stack, Select } from "@mantine/core";
import { useState } from "react";
import { useTranslation } from 'react-i18next';

const LANGUAGES = [
  { value: 'ca', label: 'Català' },
  { value: 'de', label: 'Deutsch' },
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Castellano' },
  { value: 'eu', label: 'Euskara' },
  { value: 'fr', label: 'Français' },
  { value: 'gl', label: 'Galego' },
  { value: 'it', label: 'Italiano' },
];

export type LanguageCode = 'ca' | 'de' | 'en' | 'es' | 'eu' | 'fr' | 'gl' | 'it'

export function Language() {
    const [value, setValue] = useState('');
    const { t } = useTranslation(['common']);

    return (
        <Stack gap="md" w={260}>
        <Select
            label={t('settings.language')}
            data={LANGUAGES}
            value={value}
            onChange={(value) => value && setValue(value as LanguageCode)}
            allowDeselect={false}
        />
        </Stack>
  );
}