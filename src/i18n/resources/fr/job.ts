import type { UiResources } from "../en"

export const frJob: UiResources["job"] = {
  supervision: {
    stopPhoto: "Arrêter après ce mouvement",
    takePhoto: "Vérifié · Dégager et photographier le plateau",
    photo:
      "Déplacement pour la photo · Vérifier la sonde, la cause des alarmes, le câble, le dégagement et la course Y. Cette demande ne lance aucun palpage.",
    contour:
      "Relevé caméra · Quatre coins extérieurs, 24 contacts. Chaque cycle redéfinit le zéro XYZ. Vérifier chaque approche et le trajet vers le capteur d’outil. La photo ne garantit pas les dégagements.",
    reference:
      "Confirmer que le premier point est sur le support plan et qu’aucune fixation n’a été palpée. Cette grille terminée sert uniquement à une estimation.",
    share: "Confirmer et partager la grille avec MCP",
    title: "MCP · palpage supervisé",
    warning:
      "Six contacts redéfinissent le zéro XYZ. Avant le départ, vérifier la sonde, la transition du signal, la cause des alarmes, les origines, le support, le capteur d’outil, le câble, les fixations et tout le trajet affiché.",
    geometry:
      "{{corner}} · départ machine XY {{x}} / {{y}} mm · recherches {{dx}} / {{dy}} mm · profondeur {{z}} mm",
    read: "Lire le signal de sonde au repos",
    confirm: "J’ai vérifié la sonde, les références et le trajet",
    reject: "Écarter la demande",
    triggered: "Signal actif ou indisponible. Contrôler la sonde.",
    blocked:
      "Vérifier la demande et relire le signal au repos avant le départ.",
    failed: "Passerelle de palpage indisponible. Vérifier le dossier privé.",
  },
  status: {
    upNext: "À suivre",
    running: "En cours",
    waiting: "En attente",
    done: "Terminé",
    failed: "Échoué",
    stopped: "Arrêté",
    notRun: "Non exécuté",
  },
  list: {
    aria: "Étapes du travail",
  },
  checks: {
    title: "Vérifications",
    passedAt: "Réussies avant le lancement à {{time}}.",
  },
  upload: {
    title: "Envoi",
    description:
      "Le programme est écrit dans le stockage de la machine puis relu avant son démarrage.",
    parts_one: "{{size}} envoyé en {{count}} partie, relu.",
    parts_other: "{{size}} envoyé en {{count}} parties, relues.",
    single: "{{size}} envoyé et relu.",
  },
  finish: {
    title: "Fin",
    description:
      "Le travail se termine quand la machine confirme la fin du programme.",
    finishingTitle: "Fin",
    finishingDescription:
      "Les derniers blocs s’exécutent. Le travail se termine quand la machine le confirme.",
    cleaningTitle: "Nettoyage du plateau",
    cleaningDescription:
      "Le nettoyage du plateau s’exécute après le programme. Le travail se termine quand la machine le signale terminé.",
    overdue:
      "Cela prend plus de temps que prévu. Le travail reste suivi ; vérifiez la machine.",
  },
  running: {
    machineRuns: "La machine exécute le programme ; la timeline suit sa ligne.",
  },
  summary: {
    at: "au niveau de",
    anchorFallback: "son ancrage",
    noPlate: "Aucune plaque",
    runAt: "Lancement à {{time}}",
    startedElsewhere:
      "Démarré hors de cette fenêtre ; sa plaque est inconnue ici.",
    grid: "Sonde {{columns}} × {{rows}} points sur {{width}} × {{depth}} mm.",
    outlineToolpath:
      "Suit les limites du parcours d’outil de la plaque avec la pointe de la sonde.",
    outlineEdges: "Suit {{names}} avec la pointe de la sonde.",
    missingEdge: "un bord {{side}} manquant",
    noToolChange: "{{kind}} sans changement d’outil.",
    touchOff: {
      touchesTop: "Touche le dessus de la matière",
      belowProbe: "sous la sonde",
      setsWorkZ: "et définit le",
      there: "à cet endroit.",
    },
    origin: {
      finds: "Repère",
      from: "depuis",
      fromProbe: "depuis la position de la sonde",
      at: "au point",
      setsOrigin: "et définit l’origine de travail à cet endroit.",
    },
  },
  grid: {
    probing: "La machine sonde la grille.",
    failed: "La machine n’a pas pu terminer la grille.",
    completed: "La machine a mesuré la grille et compense le Z en conséquence.",
  },
  probe3d: {
    acrossXY: "X et Y",
    outsideCorner: "le coin {{corner}}",
    insideCorner: "le coin intérieur {{corner}}",
    pocketCenter: "le centre de la poche en {{axes}}",
    bossCenter: "le centre du bossage en {{axes}}",
    probing: "La machine sonde {{target}}.",
    stoppedBefore:
      "La machine a cessé de sonder {{target}} avant de le trouver.",
    noContacts:
      "La machine n’a pas signalé tous les contacts de la routine ; l’endroit où elle a trouvé {{target}} est inconnu.",
    featureCorner: "coin",
    featureCenter: "centre",
    foundIntro: "{{feature}} trouvé : origines",
    foundThere: "définies là, en machine",
    foundAnd: "et",
    foundOnTop: "sur le dessus touché",
    stockPlaced:
      "La matière de la plaque est posée sur le coin palpé, avec l’épaisseur mesurée de {{height}} mm.",
    stockPlacedUnmeasured:
      "La matière de la plaque est posée sur le coin palpé. Son épaisseur n’a pas été mesurée : elle garde la sienne.",
    stockNotPlaced: "La matière n’a pas pu être posée sur le coin palpé.",
  },
  facts: {
    top: "Dessus",
    pocket: "Poche",
    boss: "Bossage",
    contacts: "Contacts",
    stockTop: "Dessus de la matière",
    stockHeight: "Épaisseur mesurée",
    stockHeightUnmeasured:
      "Aucune : pas de mesure de la sonde au capteur d'outil dans cette opération",
    grid: "Grille",
    measured: "Mesurés",
    range: "Écart",
  },
  sensor: {
    probeAtSensor: "Sonde au capteur",
    probe3dAtSensor: "Sonde 3D au capteur",
    toolAtSensor: "Outil au capteur",
    toolNAtSensor: "T{{tool}} au capteur",
  },
  touch: {
    atMachine: "Dessus de la matière touché en machine",
    work: "travail",
    setWork: "et Z de travail à",
    there: "défini à cet endroit.",
    g38Only:
      "La machine ne transmet pas la mesure de ce toucher : elle touche avec G38.2.",
    anchorOnly:
      "La machine ne transmet ses mesures que lorsqu’elle sonde depuis un ancrage enregistré, l’origine de travail restant relative à celui-ci.",
  },
  transfer: {
    preparingTitle: "Préparation de la machine",
    preparingDescription:
      "Vérification de la prise d’origine et de l’état de la machine, puis application des aides de la plaque.",
    uploadingTitle: "Envoi du programme",
    uploadingDescription:
      "Le programme est écrit dans le stockage de la machine.",
    uploadingPart: "Envoi de {{part}}",
    partsDescription:
      "Le programme est trop volumineux pour un seul fichier ; il est envoyé en parties coupées à ses changements d’outil. Chaque partie est écrite dans le stockage de la machine avant la lecture de la première.",
    verifyingTitle: "Vérification de l’envoi",
    verifyingDescription:
      "Chaque octet est relu et comparé avant le démarrage du programme.",
    verifyingPart: "Vérification de {{part}}",
    startingTitle: "Démarrage du programme",
    startingDescription:
      "En attente que la machine signale le programme en cours d’exécution.",
    progressAria: "Progression de l’envoi",
  },
  outcome: {
    completedTitle: "Travail terminé",
    completedDescription: "La machine a signalé la fin du programme.",
    stoppedTitle: "Travail arrêté",
    stoppedDescription:
      "Arrêt a stoppé la machine. Faites sa prise d’origine dans l’onglet Périphérique avant le prochain travail.",
    failedTitle: "Travail interrompu",
    failedDescription: "La machine a interrompu le programme.",
    unverifiedTitle: "Fin non vérifiée",
    unverifiedDescription:
      "La machine n’a pas confirmé comment le programme s’est terminé. Vérifiez la machine avant de relancer.",
    lostTitle: "Connexion perdue",
    lostDescription:
      "Le travail est peut-être encore en cours sur la machine. Vérifiez-la avant de vous reconnecter.",
    stopHint:
      "Arrêt a stoppé la machine. Faites sa prise d’origine dans l’onglet Périphérique avant le prochain travail.",
  },
  part: {
    of: "Partie {{number}} sur {{count}}",
  },
  phase: {
    noJob: "Aucun travail",
    preparing: "Préparation",
    uploading: "Envoi",
    stepPart: "{{step}} {{part}}",
    verifying: "Vérification",
    starting: "Démarrage",
    running: "En cours",
    toolChange: "Changement d’outil",
    installTool: "Monter T{{tool}}",
    reviewHeightMap: "Revoir la carte de hauteur",
    pausedBeforeOperation: "Pause avant l’opération",
    programPause: "Pause du programme",
    paused: "En pause",
    cleaningBed: "Nettoyage du plateau",
    finishing: "Fin",
    completed: "Terminé",
    stopped: "Arrêté",
    failed: "Interrompu",
    unverified: "Fin non vérifiée",
    lost: "Connexion perdue",
  },
  progress: {
    aria: "Progression du programme",
    lineOf: "Ligne {{line}} sur {{total}}",
  },
  faults: {
    title_one: "La machine a signalé une erreur",
    title_other: "La machine a signalé {{count}} erreurs",
    line: "Ligne {{line}} : ",
  },
  machine: {
    unavailable: "Indisponible.",
  },
  check: {
    device: "Périphérique connecté",
    program: "La plaque compile",
    platesClear: "Plaques espacées les unes des autres",
    platesOverlap:
      "Sa matière touche celle de {{plate}} ; écartez-les sur le plateau.",
    probeClear: "Sonde à l'écart des bords et des autres pièces",
    probeTheStock: "la matière",
    probeStartOffHits:
      "{{operation}} : la sonde part hors du dessus de {{piece}}, et sa première touche n'y trouvera rien. Pointez de nouveau le départ dessus.",
    probeStartOffNear:
      "{{operation}} : la sonde part à moins de {{margin}} mm des bords palpés de {{piece}}, et pourrait manquer son dessus si {{piece}} n'est pas tout à fait là où la vue 3D la place. Pointez le départ plus à l'intérieur.",
    probeLandsOnPieceHits:
      "{{operation}} : la sonde descend sur le bord de {{piece}}. Portez cette distance à au moins {{distance}} mm, puis pointez de nouveau le départ.",
    probeLandsOnPieceNear:
      "{{operation}} : la sonde descend à moins de {{margin}} mm du bord de {{piece}}, et pourrait se poser sur l'arête si {{piece}} n'est pas tout à fait là où la vue 3D la place. Portez cette distance à au moins {{distance}} mm, puis pointez de nouveau le départ.",
    probeBelowPiece:
      "{{operation}} : la sonde descend sous {{piece}}, épaisse de {{thickness}} mm seulement, jusqu'à ce sur quoi elle repose. Réglez la profondeur sous {{thickness}} mm.",
    probeLandsOnHits:
      "{{operation}} : la sonde descend sur {{name}}. Déplacez le départ, ou écartez les pièces.",
    probeLandsOnNear:
      "{{operation}} : la sonde descend à moins de {{margin}} mm de {{name}}, et pourrait s'y poser si cette pièce n'est pas tout à fait là où la vue 3D la place. Déplacez le départ, ou écartez les pièces.",
    probeSweepsHits:
      "{{operation}} : en revenant vers le bord de {{piece}}, la sonde heurte {{name}}. Déplacez le départ le long du bord, ou déplacez {{name}}.",
    probeSweepsNear:
      "{{operation}} : en revenant vers le bord de {{piece}}, la sonde passe à moins de {{margin}} mm de {{name}}, et pourrait la heurter si cette pièce n'est pas tout à fait là où la vue 3D la place. Déplacez le départ le long du bord, ou déplacez {{name}}.",
    probeTravelsHits:
      "{{operation}} : à la hauteur Z du départ, la sonde heurte {{name}} en se déplaçant. Montez Z au-dessus, ou laissez Z vide pour vous déplacer à la hauteur de dégagement.",
    probeTravelsNear:
      "{{operation}} : à la hauteur Z du départ, la sonde passe à moins de {{margin}} mm de {{name}}, qui est plus haut. Montez Z au-dessus, ou laissez Z vide pour vous déplacer à la hauteur de dégagement.",
    probeNearPhoto:
      "{{operation}} : la sonde passe à moins de {{margin}} mm de {{name}}, dont la position a été lue sur la photo du plateau. Vérifiez sa position sur le plateau, corrigez-la au besoin puis verrouillez cette pièce, ou déplacez le départ.",
    probeStartTooLow:
      "{{operation}} : le Z du départ fait descendre la sonde dans {{piece}}, dont le dessus est à Z {{top}}. Réglez Z au moins 1 mm plus haut, ou laissez Z vide pour chercher depuis la hauteur de dégagement.",
    probeStartCutoutHits:
      "{{operation}} : la sonde part au-dessus d'une découpe de la matière, et sa première touche ne trouvera rien. Pointez le départ sur la matière.",
    probeStartCutoutNear:
      "{{operation}} : la sonde part à moins de {{margin}} mm d'une découpe de la matière, et pourrait manquer son dessus. Pointez le départ plus loin d'elle.",
    probeSideCutoutHits:
      "{{operation}} : une découpe retire le bord de la matière là où la sonde doit le toucher. Déplacez le départ le long du bord, ou palpez un autre coin.",
    probeSideCutoutNear:
      "{{operation}} : la sonde doit toucher le bord de la matière à moins de {{margin}} mm d'une découpe, et pourrait le manquer. Déplacez le départ le long du bord, ou palpez un autre coin.",
    probeOutOfTravel:
      "{{operation}} : la sonde descend hors de la zone de travail de la machine. Palpez un autre coin, ou déplacez la matière.",
    tools: "Outils assignés",
    operations: "Opérations à jour",
    designRules: "Règles de conception respectées",
    matchesMachine: "La plaque correspond à la machine",
    transfer: "Le programme est transférable",
    machine: "Machine prête",
    connecting: "Connexion…",
    connectFirst: "Connectez d’abord un périphérique.",
    waitsForPlate: "En attente d’une plaque.",
    waitsForDevice: "En attente d’un périphérique connecté.",
    waitsForCompiled: "En attente d’une plaque qui compile.",
    checkingProgram:
      "Vérification du programme selon le dialecte de la machine…",
    noProgram: "Il n’y a pas de programme à vérifier.",
    machineCannotStart:
      "La machine ne peut pas démarrer de programme pour le moment.",
    notYet: "pas encore.",
    blocker: "{{label}} : {{reason}}",
    more: "(+{{count}} de plus)",
    errors_one: "{{count}} erreur",
    errors_other: "{{count}} erreurs",
    warnings_one: "{{count}} avertissement",
    warnings_other: "{{count}} avertissements",
    sentParts_one:
      "Envoyé en {{count}} partie, coupée aux changements d’outil ; chaque partie est envoyée avant la lecture de la première.",
    sentParts_other:
      "Envoyé en {{count}} parties, coupées aux changements d’outil ; chaque partie est envoyée avant la lecture de la première.",
    linesAdjusted:
      "{{lines}} lignes ajustées pour la machine ; voir la liste G-code.",
    passes: "Réussie",
    fails: "Échouée",
    waiting: "En attente",
    passesWithWarning: "Réussie avec un avertissement",
    problemsAria: "{{label}} : problèmes",
    errorAria: "Erreur",
    warningAria: "Avertissement",
    preflight: "Vérifications préalables",
    preflightReady: "Vérifications préalables : prêt à lancer",
    preflightWaiting:
      "Le lancement devient disponible quand toutes les vérifications réussissent.",
    preflightParts:
      "Le lancement envoie le G-code listé à droite en {{parts}} parties, coupées à ses changements d’outil.",
    preflightExact: "Le lancement envoie exactement le G-code listé à droite.",
    todoAria: "Vérifications de lancement à faire",
    passedAria: "Vérifications de lancement réussies",
    allPass_one: "Les {{count}} vérification réussit",
    allPass_other: "Les {{count}} vérifications réussissent",
    morePass_one: "{{count}} vérification de plus réussit",
    morePass_other: "{{count}} vérifications de plus réussissent",
  },
  fix: {
    openDevice: "Ouvrir le périphérique",
    openPrepare: "Ouvrir Préparer",
    openOperation: "Ouvrir l’opération",
    connect: "Connecter",
    showInPrepare: "Voir dans Préparer",
    readingAnchors: "Lecture des ancrages…",
  },
  details: {
    kind: "Type",
    vendor: "Fabricant",
    product: "Référence",
    material: "Matière",
    coating: "Revêtement",
    notes: "Notes",
  },
  toolChange: {
    startedOutside:
      "Ce travail a été lancé en dehors de cette fenêtre, sa table d’outils de plaque est donc inconnue.",
    unknownNumber: "La machine n’a pas indiqué quel outil elle attend.",
    notInTable:
      "T{{number}} n’est pas dans la table d’outils de la plaque telle qu’elle a été exécutée.",
    noLibraryTool:
      "T{{number}} n’avait aucun outil de bibliothèque assigné lors de l’exécution du travail.",
    dialogTitle: "Changer l’outil",
    resumesWith: "Le travail reprend avec {{name}} après confirmation.",
    resumes: "Le travail reprend après confirmation.",
    dismiss: "Ignorer",
    confirm: "Confirmer",
    confirming: "Confirmation…",
    install: "Installer {{slot}}",
    changeTool: "Changer l’outil",
    atcWaiting: "La machine attend son changeur d’outils.",
    manualWaiting:
      "La machine attend, broche arrêtée. Installez l’outil, puis choisissez Confirmer l’installation.",
  },
  pause: {
    beforeOperation: "En pause avant {{name}}",
    beforeNext: "En pause avant l’opération suivante",
    beforeOperationDescription:
      "La plaque s’arrête ici avant cette opération. Vérifiez le montage, puis reprenez.",
    programTitle: "Pause du programme",
    programDescription:
      "Le programme s’arrête ici{{where}}{{within}}. Reprenez quand vous êtes prêt.",
    atLine: " à la ligne {{line}}",
    inOperation: " dans {{name}}",
    heldTitle: "En pause",
    heldDescription:
      "La machine maintient le programme. La reprise continue depuis ce point.",
  },
  readout: {
    region: "État de la machine",
    temperature: "Température de la broche, °C",
    speed: "Vitesse de broche, tr/min",
    vacuum: "Puissance d’aspiration, %",
    air: "Puissance d’air de broche, %",
    feed: "Avance, mm/min",
    off: "Arrêté",
    on: "Actif",
  },
  anchor: {
    followHint:
      "La machine conserve ses autres ancrages comme des décalages par rapport au premier, et les établissements de plaque conservent les leurs par rapport à lui aussi ; ils se déplacent donc avec lui sauf s’ils restent où ils sont.",
    name: "Ancrage {{number}}",
    changeLabel: "{{name}} {{axis}}",
    fromLabel: "{{name}} {{axis}} depuis {{origin}}",
    bedSetups: "les ancrages des établissements de plaque",
    savedAs: "Enregistré comme « {{name}} ».",
    resetNote:
      "Réinitialisez la machine pour que ses propres déplacements l’utilisent.",
    savedInBed: "Enregistré comme « {{name}} » de {{bed}}.",
    save: "Enregistrer comme ancrage",
    dialogTitle: "Enregistrer comme ancrage ?",
    toolSetterNote:
      "La place aussi son conserveur d’outils et son magasin d’outils par rapport à {{name}}, une fois réinitialisée.",
    resetUseNote: "La machine l’utilise une fois réinitialisée.",
    bedNote:
      "{{bed}} le conserve depuis {{origin}} ; les plaques dessus le suivent.",
    anchorField: "Ancrage",
    newInBed: "Nouvel ancrage dans {{bed}}",
    moveWith: "Déplacer {{others}} avec lui",
    listSeparator: " et ",
    tableAnchor: "Ancrage",
    tableMachineMm: "Machine · mm",
    tableMm: "mm",
    cancel: "Annuler",
    writeAnchors: "Écrire les ancrages",
    saveAnchor: "Enregistrer l’ancrage",
    writing: "Écriture…",
  },
  cut: {
    rapid: "Déplacement rapide",
    probe: "Palpage",
    air: "Ne coupe pas",
    unknownShape: "Forme d’outil inconnue",
    calculating: "Calcul…",
    unavailable: "Indisponible",
    tool: "Outil",
    depth: "Profondeur de coupe",
    width: "Largeur de coupe",
    below: "Sous le haut de la matière",
  },
  controls: {
    stop: "Arrêter",
    stopping: "Arrêt…",
    pause: "Pause",
    resume: "Reprendre",
    run: "Lancer",
    sending: "Envoi…",
    confirmInstalled: "Confirmer l’installation",
    dismiss: "Effacer",
    toolbarAria: "Contrôles du travail",
    keepTool: "Conserver T{{tool}}",
    keepToolHint:
      "La machine tient T{{tool}}, le premier outil du programme. Conservé, le travail démarre sans s’arrêter pour le changer ni le mesurer : c’est avec lui que vous réglez un moment le Z d’origine.",
  },
  settings: {
    region: "Réglages",
    vacuum: "Aspiration",
    air: "Air de broche",
  },
  timeline: {
    start: "Début",
    line: "Ligne {{line}}",
    probePoint: " · Point de palpage {{point}}",
    probePointShort: ", point de palpage {{point}}",
    sectionAria: "Chronologie du programme",
    previewTitle: "Aperçu du parcours d’outil",
    playback: "Lecture",
    playbackSpeedAria: "Vitesse de lecture",
    startAria: "Aller au début du programme",
    pauseAria: "Mettre l’aperçu en pause",
    playAria: "Lancer l’aperçu",
    sliderAria: "Chronologie du G-code",
    endAria: "Aller à la fin du programme",
    tickTitle: "{{label}} · Ligne {{line}}",
    tickAria: "Aller à {{label}} à la ligne {{line}}",
  },
  console: {
    region: "Console",
    aria: "Console de la machine",
    clear: "Effacer",
    empty: "Aucun message pour l’instant",
    command: "Commande",
    send: "Envoyer",
    unavailable: "Indisponible.",
    direction: {
      sent: "Envoyé",
      received: "Reçu",
      note: "Note",
    },
  },
  camera: {
    show: "Afficher la caméra",
    zoomIn: "Zoomer la caméra",
    zoomOut: "Dézoomer la caméra",
    zoomInTitle: "Zoom avant",
    zoomOutTitle: "Zoom arrière",
    minimize: "Réduire la caméra",
    minimizeTitle: "Réduire",
  },
  origin: {
    region: "Origine de travail",
    toolOffset: "Décalage d’outil",
  },
  indicator: {
    openTab: "Ouvrir l’onglet Travail",
  },
  jobPage: {
    region: "Travail",
    resizeConsole: "Redimensionner la console",
    resizeJobPanel: "Redimensionner le panneau du travail",
    jobPreview: "Aperçu du travail",
    resizeGcodePanel: "Redimensionner le panneau G-code",
  },
  eta: {
    left: "{{time}} restantes",
    toolChangesOne: "+ 1 changement d’outil",
    toolChangesOther: "+ {{count}} changements d’outil",
  },
  timelinePanel: {
    preview: "Aperçu du parcours d’outil",
    live: "Position en direct",
    end: "Fin du travail",
    backToLive: "Revenir à la position en direct",
    backToJob: "Revenir à la position du travail",
    probeGrid_one: "Grille de palpage · {{count}} point",
    probeGrid_other: "Grille de palpage · {{count}} points",
    programEnd: "Fin du programme",
    spindleOff: "Broche arrêtée",
    spindleOn: "Broche en marche (M{{value}})",
    pauseM0: "Pause (M0)",
  },
  listing: {
    title: "G-code",
    aria: "G-code",
    follow: "Suivi",
    runLabel: "G-code à exécuter",
    emptyTitle: "Pas de programme",
    emptyDescription: "Ajoute une plaque avec des opérations dans Préparer.",
    part: "Partie {{index}} sur {{total}}",
    operation: "Opération",
    lineLabel: "Ligne {{line}} : {{text}}{{note}}",
    changeNote: " ({{label}})",
    changeText: "{{label}} : {{before}} → {{after}}",
    pause: {
      stopBefore: "Arrêt avant l’opération",
      review: "Revue de la carte de hauteur",
      program: "Pause du programme",
    },
    change: {
      "line-number": "Numéro de ligne supprimé",
      case: "Mis en majuscules",
      pause: "Arrêt de programme envoyé en M600",
      "tool-number": "Numéro d’outil ajouté",
      "tool-change-stop": "Arrêt omis après un changement d’outil",
      "spindle-speed": "Vitesse de broche ajoutée",
    },
  },
}
