import {
  AppWindow,
  Archive,
  ArrowUpDown,
  Bookmark,
  BookmarkPlus,
  Check,
  ChevronDown,
  Clock,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson,
  FileText,
  Filter,
  Folder,
  FolderInput,
  FolderOpen,
  Globe,
  GlobeX,
  History,
  Layers,
  Link,
  List,
  Monitor,
  Moon,
  PanelRight,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Rows2,
  Rows3,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Snowflake,
  Sparkles,
  SquareCheck,
  Sun,
  Terminal,
  Trash2,
  TriangleAlert,
  Ungroup,
  Upload,
  Volume2,
  X,
  createElement,
  type IconNode,
} from 'lucide';
import { buildHighlightSegments } from '../../shared/fuzzy';

type ElementChild = Node | string | number | null | undefined | false;

interface ElementOptions {
  className?: string;
  text?: string;
  title?: string;
  id?: string;
  attrs?: Record<string, string | number | boolean | undefined>;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElementOptions = {},
  children: ElementChild[] = []
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.title !== undefined) node.title = options.title;
  if (options.id !== undefined) node.id = options.id;

  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value === undefined || value === false) continue;
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }

  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' || typeof child === 'number' ? String(child) : child);
  }

  return node;
}

export type IconName =
  | 'search'
  | 'sparkles'
  | 'trash'
  | 'x'
  | 'external'
  | 'settings'
  | 'folder'
  | 'ungroup'
  | 'check'
  | 'shield'
  | 'highlight'
  | 'eye-off'
  | 'undo'
  | 'keep'
  | 'monitor'
  | 'sun'
  | 'moon'
  | 'chevron-down'
  | 'side-panel'
  | 'popup-window'
  | 'terminal'
  | 'copy'
  | 'list'
  | 'layers'
  | 'globe'
  | 'globe-x'
  | 'pin'
  | 'pin-off'
  | 'link'
  | 'file-text'
  | 'check-square'
  | 'density-comfortable'
  | 'density-compact'
  | 'history'
  | 'download'
  | 'upload'
  | 'file-json'
  | 'bookmark'
  | 'bookmark-plus'
  | 'folder-open'
  | 'pencil'
  | 'clock'
  | 'volume'
  | 'filter'
  | 'columns'
  | 'snowflake'
  | 'alert-triangle'
  | 'archive'
  | 'folder-input'
  | 'arrow-up-down';

const ICONS: Record<IconName, IconNode> = {
  search: Search,
  sparkles: Sparkles,
  trash: Trash2,
  x: X,
  external: ExternalLink,
  settings: Settings,
  folder: Folder,
  ungroup: Ungroup,
  check: Check,
  shield: Shield,
  highlight: Eye,
  'eye-off': EyeOff,
  undo: RotateCcw,
  keep: ShieldCheck,
  monitor: Monitor,
  sun: Sun,
  moon: Moon,
  'chevron-down': ChevronDown,
  'side-panel': PanelRight,
  'popup-window': AppWindow,
  terminal: Terminal,
  copy: Copy,
  list: List,
  layers: Layers,
  globe: Globe,
  'globe-x': GlobeX,
  pin: Pin,
  'pin-off': PinOff,
  link: Link,
  'file-text': FileText,
  'check-square': SquareCheck,
  'density-comfortable': Rows2,
  'density-compact': Rows3,
  history: History,
  download: Download,
  upload: Upload,
  'file-json': FileJson,
  bookmark: Bookmark,
  'bookmark-plus': BookmarkPlus,
  'folder-open': FolderOpen,
  pencil: Pencil,
  clock: Clock,
  volume: Volume2,
  filter: Filter,
  columns: Columns2,
  snowflake: Snowflake,
  'alert-triangle': TriangleAlert,
  archive: Archive,
  'folder-input': FolderInput,
  'arrow-up-down': ArrowUpDown,
};

export function createIcon(name: IconName, size = 14): SVGElement {
  return createElement(ICONS[name], {
    width: size,
    height: size,
    class: 'icon-svg',
    'aria-hidden': 'true',
  });
}

export function createHighlightedText(text: string, indices?: number[]): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const segment of buildHighlightSegments(text, indices)) {
    if (segment.match) {
      const mark = document.createElement('mark');
      mark.className = 'fuzzy-mark';
      mark.textContent = segment.text;
      frag.append(mark);
    } else {
      frag.append(segment.text);
    }
  }
  return frag;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function createBrandAppIcon(size: number, className?: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 256 256');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  if (className) {
    svg.setAttribute('class', className);
  }

  const tile = document.createElementNS(SVG_NS, 'rect');
  tile.setAttribute('x', '0');
  tile.setAttribute('y', '0');
  tile.setAttribute('width', '256');
  tile.setAttribute('height', '256');
  tile.setAttribute('rx', '56');
  tile.setAttribute('fill', '#007AFF');

  const mark = document.createElementNS(SVG_NS, 'g');
  mark.setAttribute('transform', 'translate(41 40.6) scale(0.68)');
  mark.setAttribute('fill', '#FFFFFF');

  const crest = document.createElementNS(SVG_NS, 'path');
  crest.setAttribute(
    'd',
    'M 48 36 H 94.4 A 11 11 0 0 1 102.2 39.2 L 119.3 56.3 A 8 8 0 0 1 113.7 70 H 48 A 15 15 0 0 1 33 55 V 51 A 15 15 0 0 1 48 36 Z'
  );

  const tee = document.createElementNS(SVG_NS, 'path');
  tee.setAttribute(
    'd',
    'M 48 89 H 208 A 15 15 0 0 1 223 104 V 116 A 15 15 0 0 1 208 131 H 163 A 12 12 0 0 0 151 143 V 206 A 15 15 0 0 1 136 221 H 120 A 15 15 0 0 1 105 206 V 143 A 12 12 0 0 0 93 131 H 48 A 15 15 0 0 1 33 116 V 104 A 15 15 0 0 1 48 89 Z'
  );

  mark.append(crest, tee);
  svg.append(tile, mark);
  return svg;
}
