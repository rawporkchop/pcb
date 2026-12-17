// Board layers in stackup order, top to bottom. Swatches match the colours the viewer draws them in.
// Thicknesses are KiCad's default stackup, which the board uses (see README, Layers).
export const LAYERS = [
  { id: 'components', name: 'Components', swatch: '#6b6b6b', thickness: '' },
  { id: 'silk-top', name: 'Silkscreen top', swatch: '#f4f4f4', thickness: '' },
  { id: 'mask-top', name: 'Soldermask top', swatch: '#0b0b0b', thickness: '10 µm' },
  { id: 'copper-top', name: 'Copper top', swatch: '#8f8f8f', thickness: '35 µm' },
  { id: 'pads', name: 'Pads', swatch: '#c8c8c8', thickness: '35 µm' },
  { id: 'vias', name: 'Vias', swatch: '#8f8f8f', thickness: '1.6 mm' },
  { id: 'body', name: 'Substrate', swatch: '#1a1a1a', thickness: '1.51 mm' },
  { id: 'copper-bottom', name: 'Copper bottom', swatch: '#8f8f8f', thickness: '35 µm' },
  { id: 'mask-bottom', name: 'Soldermask bottom', swatch: '#0b0b0b', thickness: '10 µm' },
  { id: 'silk-bottom', name: 'Silkscreen bottom', swatch: '#f4f4f4', thickness: '' },
] as const

export type LayerId = (typeof LAYERS)[number]['id']
export type Visibility = Record<LayerId, boolean>

// Traces are what T toggles as a group.
export const TRACE_LAYERS: LayerId[] = ['copper-top', 'vias', 'copper-bottom']

export const initialVisibility = Object.fromEntries(
  LAYERS.map(l => [l.id, !TRACE_LAYERS.includes(l.id)]),
) as Visibility
