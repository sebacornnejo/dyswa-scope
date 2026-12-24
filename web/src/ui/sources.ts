import { sources, type SourceId } from '../config/sources';
import { h } from './dom';

export const sourceLink = (id: SourceId): HTMLAnchorElement =>
  h('a', { href: sources[id].url, target: '_blank', rel: 'noopener', 'data-source': id }, sources[id].name);
