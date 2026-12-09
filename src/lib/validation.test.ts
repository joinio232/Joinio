import { describe, expect, it } from 'vitest';
import { safeNextPath } from './validation';

describe('safeNextPath', () => {
  it('keeps same-site paths, with their query and hash', () => {
    expect(safeNextPath('/hosts/new')).toBe('/hosts/new');
    expect(safeNextPath('/manage/northside-pilates/team?tab=invites#x')).toBe('/manage/northside-pilates/team?tab=invites#x');
  });

  it('falls back when there is no next', () => {
    expect(safeNextPath(null)).toBe('/home');
    expect(safeNextPath('')).toBe('/home');
  });

  it('refuses anything that could leave the site', () => {
    for (const next of ['https://example.com', '//example.com', '/\\example.com', 'example.com', 'javascript:alert(1)']) {
      expect(safeNextPath(next)).toBe('/home');
    }
  });

  // Browsers strip tabs and newlines from URLs, so "/\t/example.com" would become "//example.com".
  it('refuses paths containing control characters or backslashes anywhere', () => {
    for (const next of ['/\t/example.com', '/\n/example.com', '/\r/example.com', '/a\\b', '/ok\u0000']) {
      expect(safeNextPath(next)).toBe('/home');
    }
  });
});
