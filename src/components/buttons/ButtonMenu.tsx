import {
  IconChevronDown,
  IconProps,
} from '@tabler/icons-react';

import { Button, Menu } from '@mantine/core';
import { ComponentType } from 'react';


type TablerIcon = ComponentType<IconProps>;

export interface MenuItemConfig {
  text: string;
  icon: TablerIcon;
  onClick?: () => void;
}

interface ButtonMenuProps {
  items: MenuItemConfig[];
  buttonLabel?: string;
}

export function ButtonMenu({ items }: ButtonMenuProps) {
    return(
        <Menu
            transitionProps={{ transition: 'pop-top-right' }}
            position="top-end"
            width={220}
            withinPortal
            radius="md"
        >
        <Menu.Target>
            <Button onClick={() => {
               
            }} variant='outline' color='gray' rightSection={<IconChevronDown size={18} stroke={1.5} />} pr={12} radius="md">
                Select pictures
            </Button>
        </Menu.Target>
        <Menu.Dropdown>
            {items.map((element) => (
                <Menu.Item
                    key={element.text}
                    leftSection={<element.icon size={16} stroke={1.5} />}
                    onClick={element.onClick}
                >
                    {element.text}
                </Menu.Item>
            ))}
        </Menu.Dropdown>
        </Menu>
    )

}

