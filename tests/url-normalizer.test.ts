import { describe, expect, it } from 'vite-plus/test';
import { getDefaultDomainQueryRules } from '../src/shared/domain-rules';
import {
  extractHostname,
  formatDisplayUrl,
  isDomainWhitelisted,
  isGroupableHttpUrl,
  isOptionsPageUrl,
  isSavableTabUrl,
  normalizeTabUrl,
} from '../src/shared/url-normalizer';

describe('normalizeTabUrl', () => {
  it('ignores blank and new tab URLs', () => {
    expect(normalizeTabUrl('', 'exact')).toBeNull();
    expect(normalizeTabUrl('   ', 'exact')).toBeNull();
    expect(normalizeTabUrl('about:blank', 'exact')).toBeNull();
    expect(normalizeTabUrl('chrome://newtab/', 'strip-tracking')).toBeNull();
    expect(normalizeTabUrl('edge://newtab', 'ignore-query')).toBeNull();
    expect(normalizeTabUrl('chrome://new-tab-page/', 'ignore-hash')).toBeNull();
  });

  it('keeps exact URL unchanged except scheme and hostname casing in exact mode', () => {
    const url = 'https://www.example.com/page/?b=2&utm_source=test#sec';
    expect(normalizeTabUrl(url, 'exact')).toBe(url);
    expect(normalizeTabUrl('HTTPS://WWW.Example.COM/Path/?A=1#Top', 'exact')).toBe(
      'https://www.example.com/Path/?A=1#Top'
    );
    expect(normalizeTabUrl('https://Example.COM', 'exact')).toBe('https://example.com');
  });

  it('strips hash, www. prefix (when another dot follows), and trailing slash in ignore-hash mode', () => {
    expect(normalizeTabUrl('https://www.example.com/docs/?page=2#install', 'ignore-hash')).toBe(
      'https://example.com/docs?page=2'
    );
    expect(normalizeTabUrl('https://example.com/docs/', 'ignore-hash')).toBe(
      normalizeTabUrl('https://www.example.com/docs#top', 'ignore-hash')
    );
    expect(normalizeTabUrl('https://www.com/path/', 'ignore-hash')).toBe('https://www.com/path');
    expect(normalizeTabUrl('https://www.example.com/#top', 'ignore-hash')).toBe(
      'https://example.com/'
    );
    // Does not strip trailing slash or www on non-http schemes
    expect(normalizeTabUrl('chrome://extensions/shortcuts/#hash', 'ignore-hash')).toBe(
      'chrome://extensions/shortcuts/'
    );
  });

  it('strips hash, www., trailing slash, tracking params and sorts remaining params in strip-tracking mode', () => {
    const a = 'https://www.example.com/item/?z=1&utm_source=x&fbclid=abc&a=2#top';
    const b = 'https://example.com/item?a=2&gclid=999&z=1';
    expect(normalizeTabUrl(a, 'strip-tracking')).toBe(normalizeTabUrl(b, 'strip-tracking'));
    expect(normalizeTabUrl(a, 'strip-tracking')).toBe('https://example.com/item?a=2&z=1');
    expect(normalizeTabUrl('https://www.com/item/?b=2&a=1', 'strip-tracking')).toBe(
      'https://www.com/item?a=1&b=2'
    );
  });

  it('strips query, hash, www., and trailing slash in ignore-query mode', () => {
    expect(normalizeTabUrl('https://www.example.com/articles/1/?ref=home#c', 'ignore-query')).toBe(
      'https://example.com/articles/1'
    );
    expect(normalizeTabUrl('https://www.example.com/?a=1', 'ignore-query')).toBe(
      'https://example.com/'
    );
    expect(normalizeTabUrl('https://www.com/path/?a=1', 'ignore-query')).toBe(
      'https://www.com/path'
    );
  });

  it('applies per-domain query param keep-rules in strip-tracking and ignore-query modes only', () => {
    const domainQueryRules = getDefaultDomainQueryRules();
    const opts = { domainQueryRules };

    // YouTube: keeps v, list, search_query; strips t, feature, si
    expect(
      normalizeTabUrl(
        'https://www.youtube.com/watch?v=abc123&t=42s&feature=youtu.be&si=xyz',
        'strip-tracking',
        opts
      )
    ).toBe('https://youtube.com/watch?v=abc123');
    expect(
      normalizeTabUrl(
        'https://www.youtube.com/results/?search_query=tabecho&sp=CAI%3D',
        'ignore-query',
        opts
      )
    ).toBe('https://youtube.com/results?search_query=tabecho');
    expect(
      normalizeTabUrl('https://youtube.com/watch?v=abc&list=PL1&index=5', 'strip-tracking', opts)
    ).toBe('https://youtube.com/watch?list=PL1&v=abc');

    // Google Search vs Docs (most-specific domain wins)
    expect(
      normalizeTabUrl(
        'https://www.google.com/search?q=chrome&rlz=1C5&oq=chrome&udm=14',
        'ignore-query',
        opts
      )
    ).toBe('https://google.com/search?q=chrome&udm=14');
    expect(
      normalizeTabUrl(
        'https://docs.google.com/spreadsheets/d/xyz/edit/?gid=99&usp=sharing&q=ignored',
        'strip-tracking',
        opts
      )
    ).toBe('https://docs.google.com/spreadsheets/d/xyz/edit?gid=99');

    // Notion: strips pvs nav tracking, keeps v and p
    expect(
      normalizeTabUrl('https://www.notion.so/ws/Page-1/?pvs=4&v=v1&p=p1', 'ignore-query', opts)
    ).toBe('https://notion.so/ws/Page-1?p=p1&v=v1');

    // Empty keepParams strips all params even in strip-tracking mode
    expect(
      normalizeTabUrl('https://news.example.com/post/?page=2&sort=new', 'strip-tracking', {
        domainQueryRules: [{ domain: 'example.com', keepParams: [], enabled: true }],
      })
    ).toBe('https://news.example.com/post');

    // Disabled rule is ignored
    expect(
      normalizeTabUrl('https://www.youtube.com/watch?v=abc&t=10', 'strip-tracking', {
        domainQueryRules: [{ domain: 'youtube.com', keepParams: ['v'], enabled: false }],
      })
    ).toBe('https://youtube.com/watch?t=10&v=abc');

    // Rules do NOT apply in exact or ignore-hash modes
    expect(
      normalizeTabUrl('https://www.youtube.com/watch?v=abc&t=10#sec', 'ignore-hash', opts)
    ).toBe('https://youtube.com/watch?v=abc&t=10');
    expect(normalizeTabUrl('https://www.youtube.com/watch?v=abc&t=10#sec', 'exact', opts)).toBe(
      'https://www.youtube.com/watch?v=abc&t=10#sec'
    );
  });

  it('does not corrupt opaque or browser schemes in ignore-query mode', () => {
    expect(normalizeTabUrl('view-source:https://example.com/page?a=1#h', 'ignore-query')).toBe(
      'view-source:https://example.com/page'
    );
    expect(normalizeTabUrl('data:text/html,hi#frag', 'ignore-query')).toBe('data:text/html,hi');
    expect(normalizeTabUrl('chrome://settings/passwords?q=foo#bar', 'ignore-query')).toBe(
      'chrome://settings/passwords'
    );
  });

  it('returns null for malformed URLs in non-exact modes', () => {
    expect(normalizeTabUrl('not a url', 'ignore-hash')).toBeNull();
    expect(normalizeTabUrl('not a url', 'strip-tracking')).toBeNull();
    expect(normalizeTabUrl('not a url', 'ignore-query')).toBeNull();
  });
});

describe('extractHostname', () => {
  it('strips www prefix and lowercases host without mangling single-label www.<tld>', () => {
    expect(extractHostname('https://WWW.GitHub.com/openai/repo')).toBe('github.com');
    expect(extractHostname('https://www.com/a')).toBe('www.com');
    expect(extractHostname('https://WWW.ORG/path')).toBe('www.org');
  });

  it('returns empty string for invalid or empty URL', () => {
    expect(extractHostname('')).toBe('');
    expect(extractHostname('::invalid::')).toBe('');
  });
});

describe('isDomainWhitelisted', () => {
  it('matches exact domains and subdomains only', () => {
    const whitelist = ['localhost', 'example.com'];
    expect(isDomainWhitelisted('http://localhost:3000/app', whitelist)).toBe(true);
    expect(isDomainWhitelisted('https://example.com/a', whitelist)).toBe(true);
    expect(isDomainWhitelisted('https://sub.example.com/a', whitelist)).toBe(true);
    expect(isDomainWhitelisted('https://myexample.com/a', whitelist)).toBe(false);
    expect(isDomainWhitelisted('https://other.org/a', whitelist)).toBe(false);
    // Single-label www.<tld> must not collapse to wildcard .<tld>
    expect(isDomainWhitelisted('https://google.com/', ['www.com'])).toBe(false);
    expect(isDomainWhitelisted('https://www.com/a', ['www.com'])).toBe(true);
    expect(isDomainWhitelisted('https://www.com/a', ['www.com.'])).toBe(true);
    expect(isDomainWhitelisted('https://example.org/', ['www.org'])).toBe(false);
  });
});

describe('isGroupableHttpUrl', () => {
  it('allows only http and https URLs', () => {
    expect(isGroupableHttpUrl('https://example.com')).toBe(true);
    expect(isGroupableHttpUrl('http://localhost:5173')).toBe(true);
    expect(isGroupableHttpUrl('chrome://extensions')).toBe(false);
    expect(isGroupableHttpUrl('chrome-extension://abc/options.html')).toBe(false);
    expect(isGroupableHttpUrl('about:blank')).toBe(false);
  });
});

describe('isSavableTabUrl', () => {
  it('allows only explicit tab protocols with valid hosts', () => {
    expect(isSavableTabUrl('https://example.com/path?a=1#b')).toBe(true);
    expect(isSavableTabUrl('http://localhost:3000/app')).toBe(true);
    expect(isSavableTabUrl('file:///Users/test/doc.pdf')).toBe(true);
    expect(isSavableTabUrl('chrome://extensions')).toBe(true);
    expect(isSavableTabUrl('edge://settings')).toBe(true);
    expect(isSavableTabUrl('chrome-extension://abcdef/options.html')).toBe(true);

    // Rejects notes, whitespace, missing ://, destructive hosts, empty hosts, external OS schemes
    expect(isSavableTabUrl('about:blank')).toBe(false);
    expect(isSavableTabUrl('about:crash')).toBe(false);
    expect(isSavableTabUrl('chrome://newtab')).toBe(false);
    expect(isSavableTabUrl('chrome://quit')).toBe(false);
    expect(isSavableTabUrl('chrome:///quit')).toBe(false);
    expect(isSavableTabUrl('chrome:quit')).toBe(false);
    expect(isSavableTabUrl('edge://crash')).toBe(false);
    expect(isSavableTabUrl('javascript:alert(1)')).toBe(false);
    expect(isSavableTabUrl('data:text/html,<h1>x</h1>')).toBe(false);
    expect(isSavableTabUrl('vbscript:msg')).toBe(false);
    expect(isSavableTabUrl('blob:https://example.com/uuid')).toBe(false);
    expect(isSavableTabUrl('mailto:user@example.com')).toBe(false);
    expect(isSavableTabUrl('steam://run/123')).toBe(false);
    expect(isSavableTabUrl('view-source:javascript:alert(1)')).toBe(false);
    expect(isSavableTabUrl('note: buy milk')).toBe(false);
    expect(isSavableTabUrl('localhost:3000/app')).toBe(false);
    expect(isSavableTabUrl('C:\\Users\\a.txt')).toBe(false);
    expect(isSavableTabUrl('https://example.com/path - Title')).toBe(false);
    expect(isSavableTabUrl('https:///no-host')).toBe(false);
  });
});

describe('isOptionsPageUrl', () => {
  it('matches exact options URL as well as hash and query deep-links only', () => {
    const prevChrome = globalThis.chrome;
    (globalThis as Record<string, unknown>).chrome = {
      runtime: {
        getURL: (path: string) => `chrome-extension://test-id/${path}`,
      },
    };
    try {
      expect(isOptionsPageUrl('chrome-extension://test-id/options.html')).toBe(true);
      expect(isOptionsPageUrl('chrome-extension://test-id/options.html#snapshots')).toBe(true);
      expect(isOptionsPageUrl('chrome-extension://test-id/options.html?tab=backup')).toBe(true);
      expect(isOptionsPageUrl('chrome-extension://test-id/options.html.bak')).toBe(false);
      expect(isOptionsPageUrl('chrome-extension://test-id/popup.html')).toBe(false);
    } finally {
      (globalThis as Record<string, unknown>).chrome = prevChrome;
    }
  });
});

describe('formatDisplayUrl', () => {
  it('shortens long URLs with ellipsis and drops www prefix without mangling www.com', () => {
    expect(formatDisplayUrl('https://www.example.com/')).toBe('example.com');
    expect(formatDisplayUrl('https://www.com/path')).toBe('www.com/path');
    const longUrl = `https://example.com/${'a'.repeat(100)}`;
    const formatted = formatDisplayUrl(longUrl, 40);
    expect(formatted.length).toBe(40);
    expect(formatted.endsWith('…')).toBe(true);
  });
});
