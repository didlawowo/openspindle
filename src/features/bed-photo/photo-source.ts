import type { PhotoPixels } from "@/domain/fixtures/bed-photo"
import type { MachineCamera } from "@/domain/fixtures/fixture-kit"
import type { MachineHost } from "@/platform/host"
import { decodePhoto, watchFrames } from "./camera-frames"
import { simulatedLens, simulatedPhoto } from "./simulated-photo"
import type { PhotoScene } from "./simulated-photo"

/** The picture kept after a move: the ones before it were taken while the exposure settled. */
const SETTLE_FRAMES = 5
const FRAME_TIMEOUT_MS = 20000

/** The captured image, read once the spindle's Y at the capture is known. */
export type Capture = (spindleY: number) => PhotoPixels | Promise<PhotoPixels>

/**
 * The real camera still supplies settled JPEG frames. On a simulator the plate's scene is
 * photographed instead, with no camera socket, using the same camera stops and telemetry.
 */
export function photoSource(
  machine: MachineHost,
  lens: MachineCamera,
  scene: PhotoScene | null
) {
  if (scene) {
    const camera = simulatedLens(lens)
    return {
      camera,
      ready: async () => {},
      next: async (): Promise<Capture> => (spindleY) =>
        simulatedPhoto(camera, scene, spindleY),
      stop: () => {},
    }
  }
  const frames = watchFrames(machine)
  return {
    camera: lens,
    ready: async () => {
      await frames.next(1, FRAME_TIMEOUT_MS)
    },
    next: async (): Promise<Capture> => {
      const jpeg = await frames.next(SETTLE_FRAMES, FRAME_TIMEOUT_MS)
      return () => decodePhoto(jpeg)
    },
    stop: frames.stop,
  }
}
