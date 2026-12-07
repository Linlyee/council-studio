import './office-animations.css';

export {
  CHARACTER_PRESETS,
  resolveCharacterAppearance,
  type CharacterAccessory,
  type CharacterAppearanceId,
  type CharacterAppearancePreset,
  type CharacterHairStyle,
  type CharacterOutfitStyle,
} from './CharacterCatalog';

export {
  OfficeCharacterFigure,
  hasPoseTopBadge,
  type AmbientLightingMode,
  type CharacterPose,
  type OfficeCharacterFigureProps,
} from './OfficeCharacterFigure';

export {
  OfficeSceneBackdrop,
  type OfficeSceneBackdropProps,
} from './OfficeSceneBackdrop';

export {
  CharacterAvatarBadge,
  type CharacterAvatarBadgeProps,
} from './CharacterAvatarBadge';

export {
  StageReactionLayer,
  type StageReactionLayerProps,
} from './StageReactionLayer';

export {
  LivingOfficeStage,
  type LivingOfficeStageProps,
} from './LivingOfficeStage';

export {
  ActorQuickCard,
  type ActorQuickCardProps,
} from './ActorQuickCard';

export {
  STUDIO_ZONES,
  STUDIO_ZONE_LIST,
  WHITEBOARD_INTERACT_RECT,
  COFFEE_STEAM_ANCHOR,
  detectDropZone,
  pickZoneSlot,
  computeSafeWalkPlan,
  clampToWalkableFloor,
  resolveNonOverlappingPositions,
  type RepulsionAnchorNode,
  type StudioZoneId,
  type StudioZoneSpec,
  type ZoneSlot,
} from './studioZones';

export {
  MANUAL_DROP_LOCK_MS,
  PICKUP_BUBBLES,
  createInitialLivingAgents,
  reconcileLivingAgents,
  tickAutonomousLife,
  applyManualDropToZone,
  type AutonomousActivity,
  type LivingActorAgent,
} from './autonomousLifeEngine';
