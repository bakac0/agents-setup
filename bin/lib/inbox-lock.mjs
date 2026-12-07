import fs from 'node:fs';
import path from 'node:path';

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const wait = new Int32Array(new SharedArrayBuffer(4));

function lockPid(file) {
  try {
    const {pid} = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) throw Error('invalid PID');
    return pid;
  } catch (error) {
    if (error.code === 'ENOENT') throw error;
    throw Error('Control lock is unreadable; inspect it before recovery.');
  }
}

function running(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

function tryAcquire(file, force) {
  const temp = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    try {
      fs.writeFileSync(temp, JSON.stringify({pid: process.pid, createdAt: new Date().toISOString()}) + '\n', {flag: 'wx', mode: 0o600});
      fs.linkSync(temp, file);
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!force) {
        let pid;
        try { pid = lockPid(file); }
        catch (error) {
          // The owner may release the lock after our link collided.
          if (error.code === 'ENOENT') return false;
          throw error;
        }
        if (!running(pid)) throw Error(`Stale control lock from dead PID ${pid}; rerun recover with --force after confirming it is dead.`);
        return pid;
      }
      const guard = `${file}.recovery`;
      let descriptor;
      try {
        try { descriptor = fs.openSync(guard, 'wx', 0o600); }
        catch (error) {
          if (error.code === 'EEXIST') throw Error('Control lock recovery is already in progress; retry after inspecting the recovery guard.');
          throw error;
        }
        // Re-read under the guard so a competitor cannot replace the recovered lock.
        if (fs.existsSync(file)) {
          const pid = lockPid(file);
          if (running(pid)) throw Error(`Control lock PID ${pid} is still running; forced recovery is refused.`);
          fs.unlinkSync(file);
        }
        fs.linkSync(temp, file);
        return true;
      } finally {
        if (descriptor !== undefined) {
          fs.closeSync(descriptor);
          fs.unlinkSync(guard);
        }
      }
    }
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function lockFile(context) {
  if (!context.metadataDir) throw Error('Work inbox is not configured.');
  fs.mkdirSync(context.metadataDir, {recursive: true});
  return path.join(context.metadataDir, 'control.lock');
}

function release(file) {
  if (fs.existsSync(file) && lockPid(file) === process.pid) fs.unlinkSync(file);
}

function checkOperation(operation) {
  if (typeof operation !== 'function') throw Error('A control-lock operation is required.');
}

export async function withControlLock(context, {force = false, timeoutMs = 10000, retryMs = 25} = {}, operation) {
  checkOperation(operation);
  const file = lockFile(context);
  const started = Date.now();
  while (true) {
    const held = tryAcquire(file, force);
    if (held === true) break;
    if (Date.now() - started >= timeoutMs) throw Error(`Control lock is held by PID ${held}.`);
    await delay(retryMs);
  }
  try {
    return await operation();
  } finally {
    release(file);
  }
}

// Profile deployment is synchronous; unlike async callers it may wait without an event loop.
export function withControlLockSync(context, {force = false, timeoutMs = 10000, retryMs = 25} = {}, operation) {
  checkOperation(operation);
  const file = lockFile(context);
  const started = Date.now();
  while (true) {
    const held = tryAcquire(file, force);
    if (held === true) break;
    if (Date.now() - started >= timeoutMs) throw Error(`Control lock is held by PID ${held}.`);
    Atomics.wait(wait, 0, 0, retryMs);
  }
  try {
    return operation();
  } finally {
    release(file);
  }
}
