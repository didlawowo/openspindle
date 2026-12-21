import type {
  Box,
  Pose,
  Profile,
} from "../../../src/domain/probing/tasks/scan/geometry.ts"
import type {
  Hypothesis,
  Target,
} from "../../../src/domain/probing/tasks/scan/plan.ts"
import type { Fault, Solid } from "./contact.ts"

export type Scene = {
  title: string
  description: string
  hypothesis: Hypothesis
  solids: Solid[]
  fault?: Fault
}

const box = (name: string, min: Pose, max: Pose): Box => ({ name, min, max })
export const profile: Profile = {
  travel: box("Course", [0, 0, 1.1], [180, 180, 50]),
  start: [18, 18, 32],
  radius: 1,
  parts: {
    stem: box("Tige", [-0.35, -0.35, 0.95], [0.35, 0.35, 12]),
    body: box("Corps", [-4, -4, 12], [4, 4, 22]),
    holder: box("Porte-outil", [-7, -7, 22], [7, 7, 30]),
    cable: box("Câble", [3, -2, 15], [13, 2, 30]),
  },
}
const support: Solid = {
  ...box("Support", [0, 0, -4], [180, 180, 0]),
  material: "support",
}
const clamp: Solid = {
  ...box("Bride", [125, 78, 6], [162, 102, 12]),
  material: "clamp",
}
const screw: Solid = {
  ...box("Vis", [151, 86, 0], [158, 94, 17]),
  material: "clamp",
}

function hypotheses(): Hypothesis {
  const name = "Plaque"
  const left = box(name, [26.5, 40, 0], [70, 140, 6.1])
  const right = box(name, [110, 40, 0], [150.5, 140, 6.1])
  const front = box(name, [70, 40, 0], [110, 75, 6.1])
  const back = box(name, [70, 105, 0], [110, 140, 6.1])
  const targets: Target[] = []
  for (const point of [
    [50, 54, 6],
    [126, 56, 6],
    [52, 124, 6],
  ] as const) {
    targets.push({
      label: "Dessus",
      box: point[0] < 70 ? left : right,
      axis: 2,
      sign: 1,
      point,
      tolerance: 0.1,
    })
  }
  function wall(
    label: string,
    target: Box,
    axis: 0 | 1,
    sign: 1 | -1,
    edge: number,
    positions: number[],
    tolerance = 0
  ) {
    for (const cross of positions) {
      const point: Pose = axis === 0 ? [edge, cross, 5.35] : [cross, edge, 5.35]
      targets.push({ label, box: target, axis, sign, point, tolerance })
    }
  }
  wall("Bord gauche", left, 0, -1, 30, [50, 90, 130], 3.5)
  wall("Bord droit", right, 0, 1, 150, [57, 90, 124], 0.5)
  wall("Bord avant", front, 1, -1, 40, [78, 90, 102])
  wall("Bord arrière", back, 1, 1, 140, [78, 90, 102])
  wall("Ouverture · gauche", left, 0, 1, 70, [81, 90, 99])
  wall("Ouverture · droite", right, 0, -1, 110, [81, 90, 99])
  wall("Ouverture · avant", front, 1, 1, 75, [78, 90, 102])
  wall("Ouverture · arrière", back, 1, -1, 105, [78, 90, 102])
  return {
    profile,
    targets,
    obstacles: [support, left, right, front, back, clamp, screw],
    references: true,
  }
}

function stock(
  x: number,
  y: number,
  x2: number,
  y2: number,
  rotation = 0
): Solid {
  return {
    ...box("Plaque", [x, y, 0], [x2, y2, 6]),
    rotation,
    material: "stock",
  }
}
function example(
  title: string,
  description: string,
  west: Solid[] = [stock(30, 40, 70, 140)]
): Scene {
  return {
    title,
    description,
    hypothesis: hypotheses(),
    solids: [
      support,
      ...west,
      stock(110, 40, 150, 140),
      stock(70, 40, 110, 75),
      stock(70, 105, 110, 140),
      clamp,
      screw,
    ],
  }
}

export function examples(): Scene[] {
  const usual = example(
    "Plaque évidée",
    "Le trou est dégagé dans ce modèle. La bride et sa vis interdisent une partie du flanc droit."
  )
  const notch = example(
    "Encoche masquée",
    "Les trois premiers contacts du flanc gauche sont alignés. Un point intermédiaire révèle une encoche de 3 mm.",
    [stock(30, 40, 70, 66), stock(33, 66, 70, 74), stock(30, 74, 70, 140)]
  )
  const tilted = example(
    "Flanc incliné",
    "Le bord gauche est tourné dans le plan du plateau. Les hauteurs restent relatives, faute de référence d’outil.",
    [stock(30, 40, 55, 140, 0.045), stock(52, 42, 70, 138)]
  )
  tilted.hypothesis.references = false
  const travel = example(
    "Course limitée",
    "Les descentes à gauche sortent de la course simulée. Les autres cibles restent examinées."
  )
  travel.hypothesis.profile = {
    ...profile,
    start: [26, 18, 32],
    travel: { ...profile.travel, min: [25, 0, 1.1] },
  }
  const surprise = example(
    "Obstacle imprévu",
    "Une fixation absente des hypothèses coupe la deuxième descente."
  )
  surprise.solids.push({
    ...box("Butée", [120, 51, 6], [133, 62, 15]),
    material: "clamp",
  })
  const narrow = example(
    "Ouverture encombrée",
    "Un insert empêche de descendre dans le trou. Les approches sont refusées avant le transfert."
  )
  const insert: Solid = {
    ...box("Insert", [75, 78, 0], [105, 102, 8]),
    material: "clamp",
  }
  narrow.hypothesis.obstacles.push(insert)
  narrow.solids.push(insert)
  const cable = example(
    "Câble exposé",
    "La bille pourrait descendre, mais le câble rencontrerait la butée haute. Le premier transfert est refusé."
  )
  const post: Solid = {
    ...box("Butée haute", [60, 53, 6], [63, 56, 28]),
    material: "clamp",
  }
  cable.hypothesis.obstacles.push(post)
  cable.solids.push(post)
  const incidents: Scene[] = (["alarm", "missing", "drift"] as const).map(
    (fault, i) => ({
      ...usual,
      title: ["Alarme", "Signal absent", "Position incohérente"][i],
      description:
        "Défaut injecté à la deuxième recherche. Le premier relevé est conservé. Aucune reprise.",
      fault,
    })
  )
  return [usual, notch, tilted, travel, narrow, cable, surprise, ...incidents]
}
