import * as THREE from "three"
import type { RackMarker } from "../rack-viewer-layout"

/** The model-only rack overlay owns its geometry and never participates in machine picking. */
export class RackView {
  readonly root = new THREE.Group()

  update(markers: readonly RackMarker[]) {
    this.clear()
    for (const { center, size, occupied } of markers) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(...size),
        new THREE.MeshStandardMaterial({
          color: occupied ? 0x4488bb : 0x999999,
          transparent: true,
          opacity: 0.65,
        })
      )
      mesh.position.set(...center)
      this.root.add(mesh)
    }
  }

  clear() {
    for (const child of this.root.children as THREE.Mesh<
      THREE.BoxGeometry,
      THREE.MeshStandardMaterial
    >[]) {
      child.geometry.dispose()
      child.material.dispose()
    }
    this.root.clear()
  }
}
