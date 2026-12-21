import type { discoverBed } from "@/domain/fixtures/bed-discovery"
import type { ClampMatch } from "@/domain/fixtures/clamp-matching"
import { createAtom, useSelector } from "@tanstack/react-store"
import type { BedObject, BedView } from "@/domain/fixtures/bed-objects"
import type { BedPhoto, BedPicture } from "@/domain/fixtures/bed-photo"
import type { MachineCamera } from "@/domain/fixtures/fixture-kit"

/** What the photos of a picture show lying on the bed, and what found it there. */
export type FoundOnBed = {
  readonly evidence?: {
    discovery?: ReturnType<typeof discoverBed>
    link?: { id: string; token: string; setup: string }
    at: number
    connection: string
    clamps: readonly ClampMatch[]
  }
  /** The device whose bed was photographed, as plates name theirs (`PlateSetup.deviceId`). */
  readonly deviceId: string | null
  readonly camera: MachineCamera
  readonly photos: readonly BedPhoto[]
  readonly view: BedView
  readonly objects: readonly BedObject[]
}

type BedPictureState = {
  /** The last picture taken; kept until the next one, never saved. */
  readonly picture: BedPicture | null
  /** What that picture's photos show on the bed; null with no picture. */
  readonly found: FoundOnBed | null
  /** Whether the 3D view draws it: a view setting. */
  readonly shown: boolean
  readonly recognition: BedPicture | null
  readonly inspecting: boolean
  /** How many photos are taken of how many, while the machine takes them. */
  readonly shooting: { readonly done: number; readonly total: number } | null
  /** The user asked the photos under way to stop. */
  readonly stopRequested: boolean
}

const bedPictureAtom = createAtom<BedPictureState>({
  picture: null,
  found: null,
  shown: true,
  recognition: null,
  inspecting: false,
  shooting: null,
  stopRequested: false,
})

export const useBedPicture = () => useSelector(bedPictureAtom)

/** The picture the 3D view draws on the bed: the last taken, unless hidden. */
export const shownBedPicture = ({
  picture,
  shown,
  recognition,
  inspecting,
}: BedPictureState) => {
  if (!shown) return null
  return inspecting ? recognition : picture
}

export function setBedPicture(
  picture: BedPicture,
  found: FoundOnBed,
  recognition: BedPicture | null = null
) {
  bedPictureAtom.set((state) => ({
    ...state,
    picture,
    found,
    recognition,
    inspecting: false,
    shown: true,
  }))
}

/** Photos begin, progress or end (null); beginning and ending clear a request to stop. */
export function setShooting(shooting: BedPictureState["shooting"]) {
  bedPictureAtom.set((state) => ({
    ...state,
    shooting,
    ...(shooting?.done === 0 ? { found: null } : {}),
    stopRequested: shooting?.done ? state.stopRequested : false,
  }))
}

/** Asks the photos under way to stop after the move under way. */
export function requestStop() {
  bedPictureAtom.set((state) => ({ ...state, stopRequested: true }))
}

export const stopRequested = () => bedPictureAtom.get().stopRequested

export function toggleBedPicture() {
  bedPictureAtom.set((state) => ({ ...state, shown: !state.shown }))
}

export function toggleRecognition() {
  bedPictureAtom.set((state) => ({ ...state, inspecting: !state.inspecting }))
}

/** A Run consumes the capture, even when the controller rejects the program. */
export function retireCapture() {
  bedPictureAtom.set((state) =>
    state.found?.evidence
      ? { ...state, found: { ...state.found, evidence: undefined } }
      : state
  )
}
