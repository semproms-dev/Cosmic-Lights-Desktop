# Cosmic Lights MCP server

Servidor MCP sobre **stdio** que permite a Claude Desktop, Cursor, Windsurf y
otros clientes usar un editor de Cosmic Lights **ya abierto**. No procesa fotos
por su cuenta: envía cada llamada al puente local de la app, que ejecuta los
mismos hooks del editor que usa la interfaz.

## Requisitos

- Node.js 20 o superior.
- Cosmic Lights abierto con la versión que incluye el puente MCP.
- Haber abierto al menos una vez una carpeta de fotos en la app (el puente
  necesita que la app haya creado su directorio de datos).

## Compilación

Desde la raíz del repositorio:

```bash
pnpm install
pnpm --filter @cosmiclights/mcp-server build
```

El ejecutable queda en `packages/mcp-server/dist/index.js`.

## Configuración del cliente

### Claude Desktop

Edita `%APPDATA%\Claude\claude_desktop_config.json` (Windows),
`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) o
`~/.config/Claude/claude_desktop_config.json` (Linux):

```json
{
  "mcpServers": {
    "cosmic-lights": {
      "command": "node",
      "args": ["/RUTA/ABSOLUTA/CosmicLights/packages/mcp-server/dist/index.js"]
    }
  }
}
```

### Cursor / Windsurf

Añade el mismo bloque en `.cursor/mcp.json` o en la configuración MCP de
Windsurf. Reinicia el cliente tras cambiar el archivo.

## Seguridad

- El puente solo escucha en `127.0.0.1`, con un puerto y un token aleatorios.
  Las credenciales se guardan en `mcp-bridge.json` dentro del directorio de
  datos de la app (permisos `0600` en Unix).
- Las herramientas que escriben archivos o borran datos exigen `confirm: true`.
  Las anotaciones `readOnlyHint` / `destructiveHint` también ayudan al cliente a
  pedir confirmación.
- `cosmiclights_export` y `cosmiclights_create_directory` solo pueden escribir
  dentro de carpetas que ya hayas abierto en la app.
- No hay transporte HTTP ni OAuth: el único canal es stdio.

## Herramientas

| Herramienta | qué hace |
|---|---|
| `cosmiclights_status` | estado de la app, foto activa, carpeta, historial |
| `cosmiclights_list_photos` / `cosmiclights_open_folder` / `cosmiclights_open_photo` | navegación |
| `cosmiclights_get_edits` | lee ajustes, curvas, recorte, orientación, geometría y máscaras |
| `cosmiclights_set_adjustments` / `reset_adjustments` / `set_curve` / `reset_curves` | revelado global |
| `cosmiclights_list_presets` / `apply_preset` / `copy_adjustments` / `paste_adjustments` | presets |
| `cosmiclights_set_crop` / `clear_crop` / `set_orientation` / `set_geometry` | geometría |
| `cosmiclights_add_mask` / `remove_mask` / `set_mask_adjustment` / `set_object_prompt` / `retry_mask` | máscaras locales |
| `cosmiclights_denoise` / `cancel_denoise` | denoise nativo |
| `cosmiclights_undo` / `redo` / `save_sidecar` / `reset_all` | historial y persistencia |
| `cosmiclights_export` | exporta JPEG/PNG/WebP a una ruta permitida |
| `cosmiclights_create_directory` / `delete_directory` | carpetas |
| `cosmiclights_list_trash` / `count_trash` / `move_to_trash` / `restore_from_trash` / `delete_trash_entry` / `empty_trash` | papelera |

Si el cliente dice «Cosmic Lights is not running», abre la app y vuelve a
intentarlo. Si la app se cerró y se abrió de nuevo, el puerto cambia; el server
lee `mcp-bridge.json` en cada llamada, así que no hace falta reiniciar el
cliente.

## Variables de entorno (depuración)

- `COSMICLIGHTS_MCP_ENDPOINT_FILE`: ruta alternativa al `mcp-bridge.json`.
- `COSMICLIGHTS_MCP_URL`: URL alternativa del puente.
- `COSMICLIGHTS_MCP_TOKEN`: token alternativo.
