import { describe, it, expect } from 'vitest';
import { editStamp } from '../../src/library/edit-stamp';

describe('editStamp', () => {
  it('is the current time for a normal edit', () => {
    expect(editStamp({}, 5000)).toBe(5000);
    expect(editStamp({ addedAt: 100, updatedAt: 4000 }, 5000)).toBe(5000);
  });

  it('is later than the version it replaces, even one from the future', () => {
    expect(editStamp({ addedAt: 100, updatedAt: 9000 }, 5000)).toBe(9001);
    expect(editStamp({ addedAt: 9000 }, 5000)).toBe(9001);
  });
});
