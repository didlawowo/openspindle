import { Button } from "../../src/components/ui/button"
import { useEffect, useRef } from "react"
import * as T from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
import type { Box, Pose } from "../../src/domain/probing/tasks/scan/geometry.ts"
import type { Recording } from "../z1-simulator/scan/report.ts"

const palette = {
  support: 0x344454,
  stock: 0x83aabc,
  clamp: 0xe98e51,
  brass: 0xd9b363,
}
function setup(host: HTMLDivElement, record: Recording) {
  const renderer = new T.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  host.append(renderer.domElement)
  const scene = new T.Scene()
  scene.background = new T.Color(0x101923)
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 1200)
  camera.up.set(0, 0, 1)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.maxPolarAngle = Math.PI / 2
  controls.minZoom = 0.45
  controls.maxZoom = 16
  const assembly = new T.Group()
  const markers: T.Object3D[] = []
  const draw = () => {
    // Looking down the spindle would hide the entire feature being touched.
    assembly.visible = controls.getPolarAngle() > 0.18
    for (const marker of markers)
      if (marker.visible) marker.quaternion.copy(camera.quaternion)
    renderer.render(scene, camera)
  }
  function reset(top: boolean) {
    controls.target.set(90, 90, 8)
    camera.position.set(top ? 90 : 220, top ? 89.99 : -210, top ? 430 : 295)
    camera.zoom = 1
    camera.updateProjectionMatrix()
    controls.update()
    draw()
  }
  reset(false)
  controls.addEventListener("change", draw)
  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = host
    if (!w || !h) return
    const scale = Math.max(268 / w, 218 / h)
    camera.left = (-w * scale) / 2
    camera.right = -camera.left
    camera.top = (h * scale) / 2
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
    renderer.setSize(w, h)
    draw()
  })
  resize.observe(host)
  scene.add(new T.HemisphereLight(0xffffff, 0x8292ae, 1.65))
  const sun = new T.DirectionalLight(0xfff9ed, 2.1)
  sun.position.set(-80, -130, 240)
  scene.add(sun)
  function block(
    parent: T.Object3D,
    { min, max }: Box,
    color: number,
    rotation = 0
  ) {
    const geometry = new T.BoxGeometry(
      max[0] - min[0],
      max[1] - min[1],
      max[2] - min[2]
    )
    const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ color }))
    mesh.position.set(
      (min[0] + max[0]) / 2,
      (min[1] + max[1]) / 2,
      (min[2] + max[2]) / 2
    )
    mesh.rotation.z = rotation
    mesh.add(
      new T.LineSegments(
        new T.EdgesGeometry(geometry),
        new T.LineBasicMaterial({ color: 0x253642 })
      )
    )
    parent.add(mesh)
  }
  for (const solid of record.solids)
    block(scene, solid, palette[solid.material], solid.rotation)
  const grid = new T.GridHelper(180, 18, 0x647888, 0x516374)
  grid.rotation.x = Math.PI / 2
  grid.position.set(90, 90, 0.04)
  scene.add(grid)
  const probe = new T.Group()
  scene.add(probe)
  if (record.profile) {
    probe.add(assembly)
    for (const part of Object.values(record.profile.parts))
      block(assembly, part, 0xc0cdd4)
    probe.add(
      new T.Mesh(
        new T.SphereGeometry(record.profile.radius),
        new T.MeshStandardMaterial({ color: 0xf84456 })
      )
    )
  }
  function mark(at: Pose, color: number, r: number, ring = false) {
    const geometry = ring
      ? new T.RingGeometry(r * 0.68, r, 32)
      : new T.CircleGeometry(r, 32)
    const marker = new T.Mesh(
      geometry,
      new T.MeshBasicMaterial({ color, depthTest: false })
    )
    marker.position.set(...at)
    marker.renderOrder = 2
    markers.push(marker)
    scene.add(marker)
    return marker
  }
  const cursor = mark([0, 0, 0], 0xffffff, 3.8, true)
  const frames = record.events.map((e) => {
    const dot = e.contact ? mark(e.contact, 0x36ffbe, 1.35) : undefined
    const target = mark(
      e.expected,
      e.refusal ? 0xff654b : 0xffdd66,
      e.refusal ? 3 : 2.1,
      true
    )
    let line: T.Line | undefined
    if (e.move) {
      const geometry = new T.BufferGeometry().setFromPoints([
        new T.Vector3(...e.move.from),
        new T.Vector3(...e.at),
      ])
      line = new T.Line(
        geometry,
        new T.LineBasicMaterial({
          color: e.fault ? 0xff654b : 0x73ddff,
          transparent: true,
          opacity: 0.66,
        })
      )
      scene.add(line)
    }
    if (e.span) {
      const [x, y, z] = e.expected
      const r = e.span / 2
      const square = new T.LineLoop(
        new T.BufferGeometry().setFromPoints([
          new T.Vector3(x - r, y - r, z + 0.2),
          new T.Vector3(x + r, y - r, z + 0.2),
          new T.Vector3(x + r, y + r, z + 0.2),
          new T.Vector3(x - r, y + r, z + 0.2),
        ]),
        new T.LineBasicMaterial({ color: 0xffdd66, depthTest: false })
      )
      square.renderOrder = 1
      scene.add(square)
    }
    return { dot, target, line }
  })
  function show(index: number, progress: number, paths: boolean) {
    const e = record.events[index]
    const complete = progress >= 1
    const p = new T.Vector3(...e.at)
    if (e.move) p.lerp(new T.Vector3(...e.move.from), 1 - progress)
    probe.position.copy(p)
    cursor.position.copy(p)
    if (e.refusal) cursor.position.set(...e.expected)
    frames.forEach(({ line, dot, target }, i) => {
      if (line) line.visible = (paths && i < index) || i === index
      if (dot) dot.visible = i < index || (i === index && complete)
      target.visible =
        i === index || (i < index && Boolean(record.events[i].refusal))
    })
    draw()
  }
  function dispose() {
    resize.disconnect()
    controls.dispose()
    scene.traverse((obj) => {
      if (obj instanceof T.Mesh || obj instanceof T.Line) {
        obj.geometry.dispose()
        obj.material.dispose()
      }
    })
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement.remove()
  }
  return { show, reset, dispose }
}

export function Stage({
  record,
  index,
  paths,
  playing,
  advance,
}: {
  record: Recording
  index: number
  paths: boolean
  playing: boolean
  advance: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const stage = useRef<ReturnType<typeof setup> | null>(null)
  useEffect(() => {
    const view = setup(ref.current!, record)
    stage.current = view
    return () => view.dispose()
  }, [record])
  useEffect(() => {
    const view = stage.current!
    if (!playing) {
      view.show(index, 1, paths)
      return
    }
    const start = performance.now()
    const event = record.events[index]
    const duration = event.contact || event.refusal || event.fault ? 1050 : 380
    let frame = 0
    function tick(now: number) {
      const t = (now - start) / duration
      view.show(index, Math.min(1, t * 1.35), paths)
      if (t < 1) frame = requestAnimationFrame(tick)
      else advance()
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [record, index, paths, playing, advance])
  return (
    <div className="relative">
      <div
        className="h-[clamp(320px,53vh,740px)] w-full overflow-hidden rounded-xl"
        ref={ref}
      />
      <div className="absolute top-3 right-3 flex gap-2">
        <Button variant="secondary" onClick={() => stage.current?.reset(true)}>
          Dessus
        </Button>
        <Button variant="secondary" onClick={() => stage.current?.reset(false)}>
          Recentrer
        </Button>
      </div>
    </div>
  )
}
