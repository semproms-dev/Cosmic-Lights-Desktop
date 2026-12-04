import { McpServer, type ToolAnnotations } from '@modelcontextprotocol/server'
import * as z from 'zod/v4'
import { callApp } from './client.js'

const READ_ONLY: ToolAnnotations = {
  title: 'Read only',
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
}

const WRITES: ToolAnnotations = {
  title: 'Edits the open photo',
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
}

const DESTRUCTIVE: ToolAnnotations = {
  title: 'Destructive operation',
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
}

const CONFIRM = { confirm: z.literal(true) }

/** Uniform JSON result, with isError so the model can recover from a failure. */
function safe<A>(handler: (args: A) => Promise<unknown>): (args: A) => Promise<{
  content: { type: 'text'; text: string }[]
  isError?: boolean
}> {
  return async (args) => {
    try {
      const value = await handler(args)
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify(value ?? { ok: true }, null, 2),
        }],
      }
    } catch (error) {
      return {
        content: [{
          type: 'text' as const,
          text: error instanceof Error ? error.message : String(error),
        }],
        isError: true,
      }
    }
  }
}

/**
 * One tool per app capability. Method names are the exact strings dispatched
 * by `src/mcp/McpBridge.tsx`; tool descriptions are what the model reads.
 */
export function registerTools(server: McpServer): void {
  server.registerTool(
    'cosmiclights_status',
    {
      description: 'Check whether Cosmic Lights is running and inspect the active photo, folder and undo state.',
      annotations: READ_ONLY,
    },
    safe(() => callApp('status')),
  )

  server.registerTool(
    'cosmiclights_list_photos',
    {
      description: 'List the photos in the folder currently open in Cosmic Lights, with their edited flags.',
      annotations: READ_ONLY,
    },
    safe(() => callApp('photos.list')),
  )

  server.registerTool(
    'cosmiclights_open_folder',
    {
      description: 'Open a folder in Cosmic Lights and load its first supported photo. Requires an absolute path.',
      inputSchema: z.object({ path: z.string().min(1) }),
      annotations: WRITES,
    },
    safe((args: { path: string }) => callApp('photos.open_folder', args)),
  )

  server.registerTool(
    'cosmiclights_open_photo',
    {
      description: 'Select a photo from the folder currently open in Cosmic Lights by its absolute path.',
      inputSchema: z.object({ path: z.string().min(1) }),
      annotations: WRITES,
    },
    safe((args: { path: string }) => callApp('photos.open', args)),
  )

  server.registerTool(
    'cosmiclights_get_edits',
    {
      description: 'Read all develop settings of the open photo: adjustments, curves, crop, orientation, geometry and masks.',
      annotations: READ_ONLY,
    },
    safe(() => callApp('edits.get')),
  )

  server.registerTool(
    'cosmiclights_set_adjustments',
    {
      description: 'Set one or more develop sliders by key (for example exposure, contrast, temperature). Creates one undo step. Keys not listed are left untouched.',
      inputSchema: z.object({
        adjustments: z.record(z.string(), z.number()),
        commit: z.boolean().optional().describe('Set false to skip creating an undo step (default true).'),
      }),
      annotations: WRITES,
    },
    safe((args: { adjustments: Record<string, number>; commit?: boolean }) => callApp('edits.set', args)),
  )

  server.registerTool(
    'cosmiclights_reset_adjustments',
    {
      description: 'Reset every develop slider of the open photo to its default value.',
      inputSchema: z.object(CONFIRM),
      annotations: DESTRUCTIVE,
    },
    safe((args: { confirm: true }) => callApp('edits.reset', args)),
  )

  server.registerTool(
    'cosmiclights_set_curve',
    {
      description: 'Replace the control points of one tone-curve channel. Points use 0-255 coordinates; the identity curve is (0,0) to (255,255).',
      inputSchema: z.object({
        channel: z.enum(['rgb', 'red', 'green', 'blue']),
        points: z.array(z.object({
          x: z.number().min(0).max(255), y: z.number().min(0).max(255),
        })).min(2).max(256).refine((points) =>
          points[0].x === 0 && points[points.length - 1].x === 255
          && points.every((point, index) => index === 0 || point.x > points[index - 1].x),
        { message: 'Curve x coordinates must increase strictly from 0 to 255' }),
        commit: z.boolean().optional(),
      }),
      annotations: WRITES,
    },
    safe((args: unknown) => callApp('curve.set', args as Record<string, unknown>)),
  )

  server.registerTool(
    'cosmiclights_reset_curves',
    {
      description: 'Restore all four tone curves to the identity line.',
      inputSchema: z.object(CONFIRM),
      annotations: DESTRUCTIVE,
    },
    safe((args: { confirm: true }) => callApp('curve.reset', args)),
  )

  server.registerTool(
    'cosmiclights_list_presets',
    {
      description: 'List built-in and user presets available in Cosmic Lights.',
      annotations: READ_ONLY,
    },
    safe(() => callApp('presets.list')),
  )

  server.registerTool(
    'cosmiclights_apply_preset',
    {
      description: 'Apply a preset to the open photo. Replaces all global sliders and curves; crop, orientation and masks are left alone.',
      inputSchema: z.object({ id: z.string().min(1), commit: z.boolean().optional() }),
      annotations: WRITES,
    },
    safe((args: { id: string; commit?: boolean }) => callApp('presets.apply', args)),
  )

  server.registerTool(
    'cosmiclights_copy_adjustments',
    {
      description: "Copy a photo's develop settings into Cosmic Lights' internal clipboard. Without photoPath it uses the open photo.",
      inputSchema: z.object({ photoPath: z.string().min(1).optional() }),
      annotations: READ_ONLY,
    },
    safe((args: { photoPath?: string }) => callApp('presets.copy', args)),
  )

  server.registerTool(
    'cosmiclights_paste_adjustments',
    {
      description: "Paste the settings previously copied into Cosmic Lights' internal clipboard onto the open photo.",
      inputSchema: z.object({ commit: z.boolean().optional() }),
      annotations: WRITES,
    },
    safe((args: { commit?: boolean }) => callApp('presets.paste', args)),
  )

  server.registerTool(
    'cosmiclights_set_crop',
    {
      description: 'Set the crop rectangle in image pixels, or pass null for the full frame.',
      inputSchema: z.object({
        region: z.object({
          x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(),
        }).nullable(),
        commit: z.boolean().optional(),
      }),
      annotations: WRITES,
    },
    safe((args: unknown) => callApp('crop.set', args as Record<string, unknown>)),
  )

  server.registerTool(
    'cosmiclights_clear_crop',
    {
      description: 'Remove the crop and restore the full frame.',
      annotations: WRITES,
    },
    safe(() => callApp('crop.clear')),
  )

  server.registerTool(
    'cosmiclights_set_orientation',
    {
      description: 'Rotate, flip, reset or straighten the open photo.',
      inputSchema: z.object({
        action: z.enum(['cw', 'ccw', 'flipH', 'flipV', 'reset', 'angle']),
        angle: z.number().optional().describe('Degrees, only used by the angle action.'),
      }),
      annotations: WRITES,
    },
    safe((args: { action: string; angle?: number }) => callApp('orientation.set', args)),
  )

  server.registerTool(
    'cosmiclights_set_geometry',
    {
      description: 'Set lens distortion, perspective, scale and offset controls (each -100..100).',
      inputSchema: z.object({
        values: z.record(
          z.enum(['distortion', 'perspectiveV', 'perspectiveH', 'scaleX', 'scaleY', 'offsetX', 'offsetY']),
          z.number().min(-100).max(100),
        ),
        commit: z.boolean().optional(),
      }),
      annotations: WRITES,
    },
    safe((args: unknown) => callApp('geometry.set', args as Record<string, unknown>)),
  )

  server.registerTool(
    'cosmiclights_add_mask',
    {
      description: 'Add a local-adjustment mask. Maximum five masks per photo. Object masks need a prompt before they show a selection.',
      inputSchema: z.object({
        type: z.enum(['brush', 'subject', 'background', 'sky', 'linear', 'radial', 'object']),
        commit: z.boolean().optional(),
      }),
      annotations: WRITES,
    },
    safe((args: { type: string; commit?: boolean }) => callApp('masks.add', args)),
  )

  server.registerTool(
    'cosmiclights_remove_mask',
    {
      description: 'Remove a mask by id.',
      inputSchema: z.object({ id: z.string().min(1), commit: z.boolean().optional() }),
      annotations: DESTRUCTIVE,
    },
    safe((args: { id: string; commit?: boolean }) => callApp('masks.remove', args)),
  )

  server.registerTool(
    'cosmiclights_set_mask_adjustment',
    {
      description: 'Set one local slider of a mask (key and value are the same as the global adjustment keys).',
      inputSchema: z.object({
        id: z.string().min(1), key: z.string().min(1), value: z.number(), commit: z.boolean().optional(),
      }),
      annotations: WRITES,
    },
    safe((args: unknown) => callApp('masks.set_adjustment', args as Record<string, unknown>)),
  )

  server.registerTool(
    'cosmiclights_set_object_prompt',
    {
      description: 'Set the SAM prompt of an object mask and re-run segmentation. Points and box corners are in normalised [0,1] image coordinates; label 1 is foreground and 0 is background.',
      inputSchema: z.object({
        id: z.string().min(1),
        prompt: z.object({
          points: z.array(z.object({
            x: z.number().min(0).max(1),
            y: z.number().min(0).max(1),
            label: z.union([z.literal(0), z.literal(1)]),
          })),
          box: z.object({
            x0: z.number().min(0).max(1), y0: z.number().min(0).max(1),
            x1: z.number().min(0).max(1), y1: z.number().min(0).max(1),
          }).nullable().optional(),
          granularity: z.enum(['auto', 'whole', 'part', 'detail']).optional(),
        }),
        commit: z.boolean().optional(),
      }),
      annotations: WRITES,
    },
    safe((args: unknown) => callApp('masks.object_prompt', args as Record<string, unknown>)),
  )

  server.registerTool(
    'cosmiclights_retry_mask',
    {
      description: 'Re-run segmentation for a mask whose AI inference failed.',
      inputSchema: z.object({ id: z.string().min(1) }),
      annotations: WRITES,
    },
    safe((args: { id: string }) => callApp('masks.retry', args)),
  )

  server.registerTool(
    'cosmiclights_denoise',
    {
      description: 'Run the native NLM denoiser on the open photo. Can take a while on large RAW files; returns done, cancelled or error.',
      annotations: WRITES,
    },
    safe(() => callApp('denoise.start')),
  )

  server.registerTool(
    'cosmiclights_cancel_denoise',
    {
      description: 'Cancel an in-progress denoise.',
      annotations: WRITES,
    },
    safe(() => callApp('denoise.cancel')),
  )

  server.registerTool(
    'cosmiclights_undo',
    { description: 'Undo the last committed edit.', annotations: WRITES },
    safe(() => callApp('history.undo')),
  )

  server.registerTool(
    'cosmiclights_redo',
    { description: 'Redo the last undone edit.', annotations: WRITES },
    safe(() => callApp('history.redo')),
  )

  server.registerTool(
    'cosmiclights_get_history',
    {
      description: "List the open photo's session history, oldest first, with each entry's id, timestamp and readable change label. Also returns the active entry id.",
      annotations: READ_ONLY,
    },
    safe(() => callApp('history.get')),
  )

  server.registerTool(
    'cosmiclights_jump_to_history',
    {
      description: 'Jump to a history entry by id. Later steps are not destroyed: they stay available for redo.',
      inputSchema: z.object({ id: z.string().min(1) }),
      annotations: WRITES,
    },
    safe((args: { id: string }) => callApp('history.jump', args)),
  )

  server.registerTool(
    'cosmiclights_save_sidecar',
    {
      description: "Force the current edit to be written to the photo's .cosmiclights sidecar instead of waiting for the debounced save.",
      annotations: WRITES,
    },
    safe(() => callApp('edits.save_sidecar')),
  )

  server.registerTool(
    'cosmiclights_reset_all',
    {
      description: 'Reset the whole edit of the open photo: sliders, curves, crop, orientation, geometry and all masks.',
      inputSchema: z.object(CONFIRM),
      annotations: DESTRUCTIVE,
    },
    safe((args: { confirm: true }) => callApp('edits.reset_all', args)),
  )

  server.registerTool(
    'cosmiclights_export',
    {
      description: 'Render the current edit and write it to an absolute path inside a folder already granted to Cosmic Lights. Formats: jpeg, png, webp. EXIF is not embedded by this tool.',
      inputSchema: z.object({
        path: z.string().min(1),
        format: z.enum(['jpeg', 'png', 'webp']),
        quality: z.number().min(0).max(100).optional().describe('JPEG/WebP quality, default 90.'),
        confirm: z.literal(true),
      }),
      annotations: DESTRUCTIVE,
    },
    safe((args: unknown) => callApp('export.write', args as Record<string, unknown>)),
  )

  server.registerTool(
    'cosmiclights_create_directory',
    {
      description: 'Create a directory inside a folder already granted to Cosmic Lights.',
      inputSchema: z.object({ parentPath: z.string().min(1), name: z.string().min(1) }),
      annotations: WRITES,
    },
    safe((args: { parentPath: string; name: string }) => callApp('fs.create_directory', args)),
  )

  server.registerTool(
    'cosmiclights_delete_directory',
    {
      description: 'Delete an empty directory. Only works on directories granted to Cosmic Lights.',
      inputSchema: z.object({ path: z.string().min(1), confirm: z.literal(true) }),
      annotations: DESTRUCTIVE,
    },
    safe((args: unknown) => callApp('fs.delete_directory', args as Record<string, unknown>)),
  )

  server.registerTool(
    'cosmiclights_list_trash',
    { description: 'List the entries in the Cosmic Lights trash.', annotations: READ_ONLY },
    safe(() => callApp('trash.list')),
  )

  server.registerTool(
    'cosmiclights_count_trash',
    { description: 'Count the entries in the Cosmic Lights trash.', annotations: READ_ONLY },
    safe(() => callApp('trash.count')),
  )

  server.registerTool(
    'cosmiclights_move_to_trash',
    {
      description: 'Move a photo to the Cosmic Lights trash, with an optional 1-5 rating.',
      inputSchema: z.object({
        photoPath: z.string().min(1),
        rating: z.number().int().min(1).max(5).nullable().optional(),
        confirm: z.literal(true),
      }),
      annotations: DESTRUCTIVE,
    },
    safe((args: unknown) => callApp('trash.move', args as Record<string, unknown>)),
  )

  server.registerTool(
    'cosmiclights_restore_from_trash',
    {
      description: 'Restore a trashed photo to its original location.',
      inputSchema: z.object({ id: z.string().min(1) }),
      annotations: WRITES,
    },
    safe((args: { id: string }) => callApp('trash.restore', args)),
  )

  server.registerTool(
    'cosmiclights_delete_trash_entry',
    {
      description: 'Permanently delete one entry from the Cosmic Lights trash.',
      inputSchema: z.object({ id: z.string().min(1), confirm: z.literal(true) }),
      annotations: DESTRUCTIVE,
    },
    safe((args: unknown) => callApp('trash.delete', args as Record<string, unknown>)),
  )

  server.registerTool(
    'cosmiclights_empty_trash',
    {
      description: 'Permanently delete every entry in the Cosmic Lights trash.',
      inputSchema: z.object({ confirm: z.literal(true) }),
      annotations: DESTRUCTIVE,
    },
    safe((args: { confirm: true }) => callApp('trash.empty', args)),
  )
}
