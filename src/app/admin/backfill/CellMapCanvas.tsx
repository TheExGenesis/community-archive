'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTheme } from 'next-themes'
import useMapCamera from '@/components/home/hero/useMapCamera'
import { nextCell, type Band, type BackfillMapGrid } from '@/lib/backfillMap'
import {
  geometry,
  hitCell,
  placeLabels,
  selectionOutline,
  transform,
  type MapLabel,
  type Point,
} from '@/lib/hexMap/geometry'

export interface CellPaint {
  band: Band
  /** Dot for cells with a never-refreshed member, so colour is not alone. */
  dot: boolean
  /** An exception the reader is looking for: region labels move off it. */
  flagged: boolean
}

const ARROWS = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
} as const

function trace(ctx: CanvasRenderingContext2D, points: Point[]) {
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.closePath()
}

/**
 * The homepage map's cells and camera without its stories, pins or analytics.
 * Cells missing from `paint` have no members: outlined, never filled.
 */
export function CellMapCanvas({
  grid,
  paint,
  selected,
  active,
  onActive,
  onSelect,
}: {
  grid: BackfillMapGrid
  paint: Map<number, CellPaint>
  selected: number | null
  active: number | null
  onActive: (cell: number | null) => void
  onSelect: (cell: number | null) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 800, height: 600 })
  const dark = useTheme().resolvedTheme === 'dark'
  const geo = useMemo(() => geometry(grid), [grid])
  const camera = useMapCamera(geo.bounds, size.width, size.height)
  const t = transform(geo.bounds, size.width, size.height, camera.camera)
  const borders = useMemo(
    () =>
      geo.edges.filter(
        ({ cells: [a, b] }) =>
          b !== undefined && grid.cells[a].region !== grid.cells[b].region,
      ),
    [geo, grid],
  )

  useEffect(() => {
    const element = camera.ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [camera.ref])

  useEffect(() => {
    const element = canvas.current
    const ctx = element?.getContext('2d')
    if (!element || !ctx || !size.width || !size.height) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    element.width = Math.round(size.width * dpr)
    element.height = Math.round(size.height * dpr)
    ctx.scale(dpr, dpr)
    ctx.translate(t.x, t.y)
    ctx.scale(t.scale, t.scale)
    const px = 1 / t.scale
    const surface = dark ? '#1a1a19' : '#fcfcfb'

    ctx.beginPath()
    geo.vertices.forEach((v, id) => {
      if (!paint.has(id)) trace(ctx, v)
    })
    ctx.strokeStyle = dark ? '#33332f' : '#e4e4df'
    ctx.lineWidth = 0.75 * px
    ctx.stroke()

    paint.forEach(({ band }, id) => {
      ctx.beginPath()
      trace(ctx, geo.vertices[id])
      ctx.fillStyle = dark ? band.dark : band.light
      ctx.fill()
      // Surface gap between neighbouring fills.
      ctx.strokeStyle = surface
      ctx.lineWidth = px
      ctx.stroke()
    })

    ctx.beginPath()
    borders.forEach((edge) => {
      ctx.moveTo(edge.a.x, edge.a.y)
      ctx.lineTo(edge.b.x, edge.b.y)
    })
    ctx.strokeStyle = dark ? '#6b6b66' : '#a3a39d'
    ctx.lineWidth = px
    ctx.stroke()

    paint.forEach(({ dot }, id) => {
      if (!dot) return
      const { x, y } = grid.cells[id]
      ctx.beginPath()
      ctx.arc(x, -y, grid.radius * 0.36, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      ctx.strokeStyle = '#18181b'
      ctx.lineWidth = px
      ctx.stroke()
    })

    const outline = (id: number, width: number) => {
      ctx.beginPath()
      selectionOutline(geo.edges, new Set([id])).forEach((edge) => {
        ctx.moveTo(edge.a.x, edge.a.y)
        ctx.lineTo(edge.b.x, edge.b.y)
      })
      ctx.lineCap = 'round'
      ctx.strokeStyle = surface
      ctx.lineWidth = (width + 3) * px
      ctx.stroke()
      ctx.strokeStyle = dark ? '#ffffff' : '#0b0b0b'
      ctx.lineWidth = width * px
      ctx.stroke()
    }
    if (active !== null && active !== selected) outline(active, 1.5)
    if (selected !== null) outline(selected, 3)
  }, [
    size,
    t.x,
    t.y,
    t.scale,
    geo,
    grid,
    borders,
    paint,
    selected,
    active,
    dark,
  ])

  const labels = useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d')
    if (!ctx) return []
    const count = new Map<number, number>()
    paint.forEach((_, id) => {
      const { region } = grid.cells[id]
      count.set(region, (count.get(region) ?? 0) + 1)
    })
    ctx.font = '600 11px sans-serif'
    const widths = new Map(
      grid.regions.map((r) => [r.short, ctx.measureText(r.short).width]),
    )
    const measure = (text: string) => widths.get(text) ?? 0
    const flagged: Point[] = []
    paint.forEach((cell, id) => {
      if (cell.flagged || id === selected)
        flagged.push({
          x: grid.cells[id].x * t.scale + t.x,
          y: -grid.cells[id].y * t.scale + t.y,
        })
    })
    const reach = grid.radius * t.scale
    const hides = (label: MapLabel) =>
      flagged.some(
        (p) =>
          Math.abs(p.x - label.x) < measure(label.text) / 2 + 4 + reach &&
          Math.abs(p.y - label.y) < 8 + reach,
      )
    const placed: MapLabel[] = []
    grid.regions
      .filter((r) => count.has(r.id))
      .sort((a, b) => count.get(b.id)! - count.get(a.id)!)
      .forEach((r) => {
        // Try just above and below before giving the label up.
        for (const dy of [0, -16, 16, -32, 32, -48, 48]) {
          const label: MapLabel = {
            text: r.short,
            x: r.x * t.scale + t.x,
            y: -r.y * t.scale + t.y + dy,
            size: 11,
            kind: 'country',
            region: r.id,
          }
          if (hides(label)) continue
          if (
            placeLabels([...placed, label], measure, size.width, size.height)
              .length > placed.length
          ) {
            placed.push(label)
            break
          }
        }
      })
    return placed.map((label) => ({ ...label, width: measure(label.text) }))
  }, [grid, paint, selected, t.scale, t.x, t.y, size])
  // Fade rather than move labels under the pointer, so they do not jump.
  const focus =
    active === null
      ? null
      : {
          x: grid.cells[active].x * t.scale + t.x,
          y: -grid.cells[active].y * t.scale + t.y,
        }
  const covers = (label: Point & { width: number }) =>
    focus !== null &&
    Math.abs(focus.x - label.x) < label.width / 2 + 4 + grid.radius * t.scale &&
    Math.abs(focus.y - label.y) < 8 + grid.radius * t.scale

  const atPointer = (e: React.MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const id = hitCell(grid, {
      x: (e.clientX - rect.left - t.x) / t.scale,
      y: (e.clientY - rect.top - t.y) / t.scale,
    })
    return id !== null && paint.has(id) ? id : null
  }
  const keep = (id: number) => {
    const { x, y } = grid.cells[id]
    const sx = x * t.scale + t.x
    const sy = -y * t.scale + t.y
    // Follow the keyboard when it leaves the visible part of a zoomed map.
    if (sx < 24 || sy < 24 || sx > size.width - 24 || sy > size.height - 24)
      camera.focus(x, -y, camera.camera.zoom)
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return
    if (e.key in ARROWS) {
      e.preventDefault()
      const from = active ?? selected ?? paint.keys().next().value
      if (from === undefined) return
      const next =
        active === null && selected === null
          ? from
          : nextCell(
              grid,
              paint.keys(),
              from,
              ARROWS[e.key as keyof typeof ARROWS],
            )
      onActive(next)
      keep(next)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (active !== null) onSelect(active)
    } else if (e.key === 'Escape') {
      onSelect(null)
      onActive(null)
    } else if (e.key === '+' || e.key === '=') camera.zoomAt(1.5)
    else if (e.key === '-') camera.zoomAt(1 / 1.5)
    else if (e.key === 'Home') {
      e.preventDefault()
      camera.reset()
    }
  }
  const button =
    'h-9 min-w-9 rounded-md border bg-background px-2 text-sm hover:bg-muted'

  return (
    <div
      className="relative isolate h-[60svh] min-h-[360px] overflow-hidden rounded-lg border lg:h-[72svh]"
      style={{ background: dark ? '#1a1a19' : '#fcfcfb' }}
    >
      {/* One finger scrolls the page; two fingers move and zoom the map. */}
      <div
        ref={camera.ref}
        {...camera.handlers}
        role="application"
        tabIndex={0}
        aria-label="Member map. Arrow keys move between cells with members, Enter opens a cell, Escape clears it, plus and minus zoom, Home resets the view."
        className="absolute inset-0 cursor-grab touch-pan-y outline-offset-[-3px] active:cursor-grabbing"
        onPointerMove={(e) => {
          camera.handlers.onPointerMove(e)
          if (e.pointerType === 'mouse')
            onActive(e.buttons ? null : atPointer(e))
        }}
        onMouseLeave={() => onActive(null)}
        onBlur={() => onActive(null)}
        onClick={(e) => {
          if (!camera.moved.current) onSelect(atPointer(e))
        }}
        onKeyDown={onKeyDown}
      >
        <canvas
          ref={canvas}
          aria-hidden="true"
          className="block h-full w-full"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          {labels.map((label) => (
            <span
              key={label.region}
              className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded bg-background/75 px-1 text-[11px] font-semibold text-foreground"
              style={{
                left: label.x,
                top: label.y,
                opacity: covers(label) ? 0.25 : 1,
              }}
            >
              {label.text}
            </span>
          ))}
        </div>
      </div>
      <div
        role="group"
        aria-label="Map controls"
        className="absolute bottom-2 left-2 flex gap-1"
      >
        <button
          type="button"
          aria-label="Zoom in"
          className={button}
          onClick={() => camera.zoomAt(1.5)}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          className={button}
          onClick={() => camera.zoomAt(1 / 1.5)}
        >
          −
        </button>
        <button type="button" className={button} onClick={camera.reset}>
          Reset
        </button>
      </div>
      <p className="pointer-events-none absolute bottom-3 right-3 hidden text-[11px] text-muted-foreground sm:block">
        Cmd/Ctrl + scroll to zoom · drag to move
      </p>
    </div>
  )
}
