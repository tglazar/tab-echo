import { describe, expect, it } from 'vite-plus/test';
import { GROUP_COLORS, pickGroupColor, planDomainGroups } from '../src/shared/domain-grouping';
import type { DomainGroupingSettings, TabSnapshot } from '../src/shared/types';

function makeTab(overrides: Partial<TabSnapshot> & { id: number; url: string }): TabSnapshot {
  return {
    windowId: 1,
    index: overrides.id,
    title: `Tab ${overrides.id}`,
    active: false,
    pinned: false,
    audible: false,
    groupId: -1,
    ...overrides,
  };
}

const baseConfig: DomainGroupingSettings = {
  enabled: true,
  minTabsPerDomain: 2,
  collapseGroups: false,
};

describe('pickGroupColor', () => {
  it('returns deterministic valid Chrome tab group colors', () => {
    const c1 = pickGroupColor('github.com');
    const c2 = pickGroupColor('GitHub.com');
    expect(c1).toBe(c2);
    expect(GROUP_COLORS).toContain(c1);
  });
});

describe('planDomainGroups', () => {
  it('groups HTTP/HTTPS tabs by domain and respects minTabsPerDomain', () => {
    const tabs = [
      makeTab({ id: 1, url: 'https://www.github.com/a' }),
      makeTab({ id: 2, url: 'https://github.com/b' }),
      makeTab({ id: 3, url: 'https://github.com/c' }),
      makeTab({ id: 4, url: 'https://docs.google.com/1' }),
      makeTab({ id: 5, url: 'https://docs.google.com/2' }),
      makeTab({ id: 6, url: 'https://single.example.com' }),
      makeTab({ id: 7, url: 'chrome://extensions' }),
      makeTab({ id: 8, url: 'chrome://extensions' }),
      makeTab({ id: 9, pinned: true, url: 'https://docs.google.com/pinned' }),
    ];

    const groups = planDomainGroups(tabs, baseConfig);
    expect(groups).toHaveLength(2);
    expect(groups[0].domain).toBe('github.com');
    expect(groups[0].tabIds).toEqual([1, 2, 3]);
    expect(groups[1].domain).toBe('docs.google.com');
    expect(groups[1].tabIds).toEqual([4, 5]);

    const minThree = planDomainGroups(tabs, { ...baseConfig, minTabsPerDomain: 3 });
    expect(minThree).toHaveLength(1);
    expect(minThree[0].domain).toBe('github.com');
  });
});
