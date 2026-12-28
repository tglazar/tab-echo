import { describe, expect, it } from 'vite-plus/test';
import {
  extractHostname,
  formatDisplayUrl,
  isDomainWhitelisted,
  isGroupableHttpUrl,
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
    const url = 'https://example.com/page?b=2&utm_source=test#sec';
    expect(normalizeTabUrl(url, 'exact')).toBe(url);
    expect(normalizeTabUrl('HTTPS://Example.COM/Path?A=1#Top', 'exact')).toBe(
      'https://example.com/Path?A=1#Top'
    );
    expect(normalizeTabUrl('https://Example.COM', 'exact')).toBe('https://example.com');
  });

  it('strips only hash in ignore-hash mode', () => {
    expect(normalizeTabUrl('https://example.com/docs?page=2#install', 'ignore-hash')).toBe(
      'https://example.com/docs?page=2'
    );
  });

  it('strips hash and tracking params and sorts remaining params in strip-tracking mode', () => {
    const a = 'https://example.com/item?z=1&utm_source=x&fbclid=abc&a=2#top';
    const b = 'https://example.com/item?a=2&gclid=999&z=1';
    expect(normalizeTabUrl(a, 'strip-tracking')).toBe(normalizeTabUrl(b, 'strip-tracking'));
    expect(normalizeTabUrl(a, 'strip-tracking')).toBe('https://example.com/item?a=2&z=1');
  });

  it('strips query, hash and trailing slash in ignore-query mode', () => {
    expect(normalizeTabUrl('https://example.com/articles/1/?ref=home#c', 'ignore-query')).toBe(
      'https://example.com/articles/1'
    );
    expect(normalizeTabUrl('https://example.com/?a=1', 'ignore-query')).toBe(
      'https://example.com/'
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
  it('strips www prefix and lowercases host', () => {
    expect(extractHostname('https://WWW.GitHub.com/openai/repo')).toBe('github.com');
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

describe('formatDisplayUrl', () => {
  it('shortens long URLs with ellipsis and drops www prefix', () => {
    expect(formatDisplayUrl('https://www.example.com/')).toBe('example.com');
    const longUrl = `https://example.com/${'a'.repeat(100)}`;
    const formatted = formatDisplayUrl(longUrl, 40);
    expect(formatted.length).toBe(40);
    expect(formatted.endsWith('…')).toBe(true);
  });
});
