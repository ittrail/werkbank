/** Was sich mit etwas auf einem anderen PC gerade machen lässt. Verbotenes lehnt der Kern ohnehin ab; hier geht es darum, es gar nicht erst anzubieten. */
import { t } from '../shared/i18n';
import { peerKey, peerOf } from '../shared/peer';
import { state } from './store';

export interface Rights {
  /** Liegt auf einem anderen PC: Pfade gelten nur dort und werden hier nie geöffnet */
  far: boolean;
  online: boolean;
  /** Dort ist „Arbeiten“ freigegeben, auch wenn der PC gerade weg ist */
  may: boolean;
  /** Jetzt sofort starten, schreiben, ändern */
  work: boolean;
  /** Dazu gehört, dass der andere PC Zeitpläne und das Weitermachen nach dem Limit schon kennt */
  plan: boolean;
  /** Und dass er den Ordner des Projekts zeigen kann. Ansehen genügt dafür nicht, denn darin liegen auch Zugangsdaten, etwa in .env */
  files: boolean;
  /** Name des anderen PCs */
  pc: string;
}
const HERE: Rights = { far: false, online: true, may: true, work: true, plan: true, files: true, pc: '' };

/** id: Kennung eines Projekts oder von etwas darin */
export function rightsOf(id: string | undefined): Rights {
  const key = peerOf(id);
  if (!key) return HERE;
  const peer = state.remote.peers.find((x) => peerKey(x.id) === key), level = state.projects.find((x) => peerOf(x.id) === key)?.level ?? peer?.granted?.level;
  const online = peer?.status === 'verbunden', may = level === 'arbeiten';
  return { far: true, online, may, work: online && may, plan: online && may && !!peer?.can?.includes('plan'), files: online && may && !!peer?.can?.includes('dateien'), pc: peer?.name ?? t('remote.otherPc') };
}
/** Der Satz dazu, '' wenn alles geht */
export const whyNot = (r: Rights): string => (!r.online ? t('remote.farAway', { name: r.pc }) : !r.work ? t('remote.farView', { name: r.pc }) : '');
