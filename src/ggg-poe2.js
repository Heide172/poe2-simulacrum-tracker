'use strict';

const { isExpired, refresh } = require('./ggg-oauth');

/**
 * Thin GGG OAuth API client for PoE2 character data.
 *
 *   GET https://api.pathofexile.com/character/poe2            → list characters
 *   GET https://api.pathofexile.com/character/poe2/<name>     → one character
 *       (equipment, skills, rucksack[, jewels]) — `rucksack` is PoE2's loot bag.
 *
 * Per project discipline we do NOT yet parse the character/rucksack shape — we
 * have no real sample. This client fetches RAW JSON so a first real response can
 * be captured and the parser built against it (like items.js was).
 *
 * Tokens auto-refresh when expired; `onToken` is called with the new token so
 * the caller can persist it.
 */

const API = 'https://api.pathofexile.com';
const UA = 'poe2-sim-tracker/0.1';

class Poe2Client {
  /**
   * @param {object} o
   * @param {string} o.clientId
   * @param {object} o.token        stored token { accessToken, refreshToken, expiresAt }
   * @param {(tok)=>void} [o.onToken] called when the token is refreshed
   * @param {Function} [o.fetchImpl]
   */
  constructor({ clientId, token, onToken, fetchImpl } = {}) {
    this.clientId = clientId;
    this.token = token;
    this.onToken = onToken;
    this.fetchImpl = fetchImpl || globalThis.fetch;
  }

  async _validToken() {
    if (!this.token) throw new Error('not connected (no token)');
    if (isExpired(this.token)) {
      if (!this.token.refreshToken) throw new Error('token expired and no refresh token');
      this.token = await refresh({ clientId: this.clientId, refreshToken: this.token.refreshToken, fetchImpl: this.fetchImpl });
      if (this.onToken) this.onToken(this.token);
    }
    return this.token;
  }

  async _get(path) {
    const tok = await this._validToken();
    const res = await this.fetchImpl(`${API}${path}`, {
      headers: { Authorization: `Bearer ${tok.accessToken}`, 'User-Agent': UA, Accept: 'application/json' },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`GGG ${res.status} ${path}: ${text.slice(0, 200)}`);
    try { return JSON.parse(text); } catch { throw new Error(`GGG non-JSON for ${path}`); }
  }

  /** List the account's PoE2 characters (raw). */
  listCharacters() {
    return this._get('/character/poe2');
  }

  /** Fetch one PoE2 character by name (raw JSON — includes rucksack). */
  getCharacter(name) {
    return this._get(`/character/poe2/${encodeURIComponent(name)}`);
  }
}

module.exports = { Poe2Client, API };
