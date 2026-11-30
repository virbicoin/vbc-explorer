import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { isConnected } from '@/lib/db';
import { MissingMongoUriError } from '@/lib/db/uri';
import { connectDB } from '@/models/index';

describe('connectDB without a configured URI', () => {
  it('rejects with MissingMongoUriError and does not try a default localhost', async () => {
    const previousUri = process.env.MONGODB_URI;
    const previousCwd = process.cwd();
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'vbc-nouri-')); // no config.json here
    delete process.env.MONGODB_URI;
    process.chdir(empty);
    try {
      await expect(connectDB()).rejects.toBeInstanceOf(MissingMongoUriError);
      expect(mongoose.connection.readyState).toBe(mongoose.ConnectionStates.disconnected);
    } finally {
      process.chdir(previousCwd);
      if (previousUri === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = previousUri;
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe('isConnected', () => {
  it('returns true only for the mongoose "connected" readyState', () => {
    expect(isConnected(mongoose.ConnectionStates.connected)).toBe(true);
  });

  it('returns false for disconnected/connecting/disconnecting states', () => {
    expect(isConnected(mongoose.ConnectionStates.disconnected)).toBe(false);
    expect(isConnected(mongoose.ConnectionStates.connecting)).toBe(false);
    expect(isConnected(mongoose.ConnectionStates.disconnecting)).toBe(false);
  });
});
