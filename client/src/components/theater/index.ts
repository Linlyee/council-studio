import './theater.css';

export {
  synthesizeActorsForTurn,
  extractSpotlightSubtitle,
  getShortRoleLabel,
  parseTurnTheaterMeta,
  stripMarkdownToNaturalText,
  clipNaturalSpeech,
} from './replayActors';

export {
  LiveSpotlightBar,
  type LiveSpotlightBarProps,
} from './LiveSpotlightBar';

export {
  TheaterActionStrip,
  type TheaterActionStripProps,
} from './TheaterActionStrip';
