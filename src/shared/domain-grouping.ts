import type { DomainGroupingSettings, TabSnapshot } from './types';
import { extractHostname, isGroupableHttpUrl } from './url-normalizer';

export type TabGroupColor = `${chrome.tabGroups.Color}`;

export const GROUP_COLORS: TabGroupColor[] = [
  'blue',
  'cyan',
  'purple',
  'green',
  'orange',
  'pink',
  'yellow',
  'red',
  'grey',
];

export interface PlannedDomainGroup {
  domain: string;
  title: string;
  color: TabGroupColor;
  tabIds: number[];
}

export function pickGroupColor(domain: string): TabGroupColor {
  let hash = 0;
  const input = domain.toLowerCase();
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return GROUP_COLORS[hash % GROUP_COLORS.length];
}

export function planDomainGroups(
  tabs: TabSnapshot[],
  config: DomainGroupingSettings
): PlannedDomainGroup[] {
  const minTabs = Math.max(2, Math.round(config.minTabsPerDomain || 2));
  const byDomain = new Map<string, number[]>();

  for (const tab of tabs) {
    // Chrome does not allow pinned tabs inside tab groups.
    if (tab.pinned) continue;
    if (!isGroupableHttpUrl(tab.url)) continue;

    const domain = extractHostname(tab.url);
    if (!domain) continue;

    const existing = byDomain.get(domain);
    if (existing) {
      existing.push(tab.id);
    } else {
      byDomain.set(domain, [tab.id]);
    }
  }

  const planned: PlannedDomainGroup[] = [];
  for (const [domain, tabIds] of byDomain.entries()) {
    if (tabIds.length < minTabs) continue;
    planned.push({
      domain,
      title: domain,
      color: pickGroupColor(domain),
      tabIds,
    });
  }

  return planned.sort((a, b) => {
    if (b.tabIds.length !== a.tabIds.length) return b.tabIds.length - a.tabIds.length;
    return a.domain.localeCompare(b.domain);
  });
}
