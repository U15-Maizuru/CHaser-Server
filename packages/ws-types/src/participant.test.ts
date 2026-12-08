import { describe, expect, it } from 'vitest';
import { parseParticipantJoinLink, participantJoinLink } from './participant.js';

describe('参加の案内のリンク', () => {
  it('作ったリンクから、アドレスと参加コードを取り出せる', () => {
    const link = participantJoinLink('192.168.0.10:8765', 'ABCD-EFGH');
    expect(link).toBe('chaser-client://join?address=192.168.0.10%3A8765&code=ABCD-EFGH');
    expect(parseParticipantJoinLink(` ${link} `)).toEqual({ address: '192.168.0.10:8765', code: 'ABCD-EFGH' });
  });
  it('この形式でないもの・項目が欠けたものは null', () => {
    expect(parseParticipantJoinLink('192.168.0.10:8765')).toBeNull();
    expect(parseParticipantJoinLink('chaser-client://join?address=x')).toBeNull();
    expect(parseParticipantJoinLink('https://example.com/join?address=x&code=y')).toBeNull();
  });
});
