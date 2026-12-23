import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  executableDirs,
  findExecutable,
  killProcessTree,
  LaunchError,
  parseNpmCmdShim,
  processGroupOptions,
  readSmallText,
  resolveLaunch,
  superviseProcess,
  taskkillPath,
  windowsExtensions,
  type KillDeps,
  type LaunchEnv,
} from "../../../src/server/agents/process.ts";

// Atajo real que genera npm (cmd-shim) para `@anthropic-ai/claude-code` en %APPDATA%\npm.
const NPM_SHIM = [
  "@ECHO off",
  "GOTO start",
  ":find_dp0",
  "SET dp0=%~dp0",
  "EXIT /b",
  ":start",
  "SETLOCAL",
  "CALL :find_dp0",
  "",
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ") ELSE (",
  '  SET "_prog=node"',
  "  SET PATHEXT=%PATHEXT:;.JS;=;%",
  ")",
  "",
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
  "",
].join("\r\n");

const OLD_SHIM = '@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n) ELSE (\r\n  node  "%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n)';

const files = (list: string[]) => {
  const set = new Set(list.map((f) => f.toLowerCase()));
  return (p: string) => set.has(p.toLowerCase());
};

describe("búsqueda de CLI de agentes", () => {
  it("POSIX: PATH absoluto, sin node_modules ni relativas, con las carpetas de siempre al final", () => {
    const dirs = executableDirs({ platform: "darwin", env: { PATH: "/usr/bin:.:rel/bin:/repo/node_modules/.bin:/usr/bin" }, home: "/Users/a" });
    assert.deepEqual(dirs, ["/usr/bin", "/Users/a/.local/bin", "/opt/homebrew/bin", "/usr/local/bin"]);
    assert.equal(
      findExecutable("claude", { platform: "linux", env: { PATH: "/usr/bin" }, home: "/home/a", isFile: files(["/home/a/.local/bin/claude"]) }),
      "/home/a/.local/bin/claude",
    );
  });

  it("Windows: PATHEXT en orden, `Path` con mayúsculas mixtas, %APPDATA%\\npm y sin carpetas relativas", () => {
    const env = { Path: "C:\\Windows\\System32;.;relative;\"C:\\Tools\\bin\";C:\\proj\\node_modules\\.bin", PATHEXT: ".COM;.EXE;.BAT;.CMD;.VBS;.JS", APPDATA: "C:\\Users\\a\\AppData\\Roaming" };
    const dirs = executableDirs({ platform: "win32", env, home: "C:\\Users\\a" });
    assert.deepEqual(dirs, ["C:\\Windows\\System32", "C:\\Tools\\bin", "C:\\Users\\a\\.local\\bin", "C:\\Users\\a\\AppData\\Roaming\\npm"]);
    assert.deepEqual(windowsExtensions(env), [".com", ".exe", ".bat", ".cmd"]);
    assert.deepEqual(windowsExtensions({}), [".com", ".exe", ".bat", ".cmd"]);
    // .js de PATHEXT nunca: lo abriría Windows Script Host.
    assert.deepEqual(windowsExtensions({ PATHEXT: ".JS;.VBS" }), [".exe", ".cmd"]);
    const isFile = files(["C:\\Users\\a\\AppData\\Roaming\\npm\\claude.cmd", "C:\\Users\\a\\.local\\bin\\claude.exe"]);
    // La primera carpeta que lo tiene gana; dentro de ella, el orden de PATHEXT.
    assert.equal(findExecutable("claude", { platform: "win32", env, home: "C:\\Users\\a", isFile }), "C:\\Users\\a\\.local\\bin\\claude.exe");
    assert.equal(
      findExecutable("codex", { platform: "win32", env, home: "C:\\Users\\a", isFile: files(["C:\\Users\\a\\AppData\\Roaming\\npm\\codex.cmd"]) }),
      "C:\\Users\\a\\AppData\\Roaming\\npm\\codex.cmd",
    );
    assert.equal(findExecutable("../evil", { platform: "win32", env, home: "C:\\Users\\a", isFile: () => true }), null);
  });
});

describe("lanzar sin shell", () => {
  const winEnv = (over: Partial<LaunchEnv> = {}): LaunchEnv => ({
    platform: "win32",
    readSmallText: () => NPM_SHIM,
    isFile: files(["C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js"]),
    findNode: () => "C:\\Program Files\\nodejs\\node.exe",
    ...over,
  });
  // Argumentos con todo lo que cmd.exe interpretaría: nunca pasan por una shell.
  const hostile = ["--mcp-config", '{"a":"%PATH% & calc ^ | \\"x\\" !x!"}', "--model", "a&b"];

  it("macOS/Linux y .exe: tal cual", () => {
    assert.deepEqual(resolveLaunch("/usr/bin/claude", hostile, winEnv({ platform: "darwin" })), { command: "/usr/bin/claude", args: hostile });
    assert.deepEqual(resolveLaunch("C:\\a\\claude.EXE", hostile, winEnv()), { command: "C:\\a\\claude.EXE", args: hostile });
  });

  it("atajo de npm: Node con el script y los argumentos intactos", () => {
    const out = resolveLaunch("C:\\npm\\claude.cmd", hostile, winEnv());
    assert.deepEqual(out, { command: "C:\\Program Files\\nodejs\\node.exe", args: ["C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js", ...hostile] });
    // Con node.exe junto al atajo, ese.
    const local = resolveLaunch("C:\\npm\\claude.cmd", [], winEnv({ isFile: files(["C:\\npm\\node.exe", "C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js"]) }));
    assert.equal(local.command, "C:\\npm\\node.exe");
  });

  it("formas de atajo y rechazos", () => {
    assert.equal(parseNpmCmdShim(NPM_SHIM), "node_modules\\@anthropic-ai\\claude-code\\cli.js");
    assert.equal(parseNpmCmdShim(OLD_SHIM), "node_modules\\@openai\\codex\\bin\\codex.js");
    assert.equal(parseNpmCmdShim('"%dp0%\\%EVIL%\\x.js" %*'), null);
    assert.equal(parseNpmCmdShim('"%dp0%\\a&calc.js" %*'), null);
    assert.equal(parseNpmCmdShim("@echo off\r\nnode x.js %*"), null);
    assert.throws(() => resolveLaunch("C:\\npm\\tool.bat", [], winEnv({ readSmallText: () => "@echo off\r\nstart calc" })), LaunchError);
    assert.throws(() => resolveLaunch("C:\\npm\\claude.cmd", [], winEnv({ isFile: () => false })), /no existe/);
    assert.throws(() => resolveLaunch("C:\\npm\\claude.cmd", [], winEnv({ findNode: () => null })), /Node\.js/);
    assert.throws(() => resolveLaunch("C:\\npm\\claude.ps1", [], winEnv()), LaunchError);
    assert.throws(
      () => resolveLaunch("C:\\npm\\x.cmd", [], winEnv({ readSmallText: () => '"%dp0%\\x.vbs" %*', isFile: () => true })),
      /tipo de archivo/,
    );
    const exe = resolveLaunch("C:\\npm\\codex.cmd", ["exec"], winEnv({ readSmallText: () => '"%dp0%\\node_modules\\@openai\\codex\\codex.exe"   %*', isFile: () => true }));
    assert.deepEqual(exe, { command: "C:\\npm\\node_modules\\@openai\\codex\\codex.exe", args: ["exec"] });
  });

  it("opciones de spawn por plataforma", () => {
    assert.deepEqual(processGroupOptions("darwin"), { detached: true, windowsHide: true });
    assert.deepEqual(processGroupOptions("linux"), { detached: true, windowsHide: true });
    assert.deepEqual(processGroupOptions("win32"), { detached: false, windowsHide: true });
  });
});

describe("parar el árbol del agente", () => {
  const record = (platform: NodeJS.Platform, fail = 0) => {
    const calls: unknown[][] = [];
    let failures = fail;
    const deps: KillDeps = {
      platform,
      env: { SystemRoot: "C:\\Windows" },
      kill: (pid, signal) => {
        calls.push(["kill", pid, signal]);
        if (failures-- > 0) throw new Error("ESRCH");
      },
      spawn: (command, args, options) => {
        calls.push(["spawn", command, args, options.windowsHide]);
        return { on: () => undefined } as never;
      },
    };
    return { calls, deps };
  };

  it("POSIX: grupo primero, proceso si el grupo falla", () => {
    const a = record("linux");
    assert.equal(killProcessTree(42, "SIGTERM", a.deps), true);
    assert.deepEqual(a.calls, [["kill", -42, "SIGTERM"]]);
    const b = record("darwin", 1);
    killProcessTree(42, "SIGTERM", b.deps);
    assert.deepEqual(b.calls, [["kill", -42, "SIGTERM"], ["kill", 42, "SIGTERM"]]);
    const c = record("darwin", 1);
    assert.equal(killProcessTree(42, "SIGKILL", c.deps), false);
    assert.deepEqual(c.calls, [["kill", -42, "SIGKILL"]]);
    assert.equal(killProcessTree(undefined, "SIGTERM", a.deps), false);
    assert.equal(killProcessTree(0, "SIGTERM", a.deps), false);
  });

  it("Windows: taskkill /T /F por ruta absoluta, nunca pid negativo", () => {
    const w = record("win32");
    killProcessTree(42, "SIGTERM", w.deps);
    assert.deepEqual(w.calls, [["spawn", "C:\\Windows\\System32\\taskkill.exe", ["/pid", "42", "/T", "/F"], true]]);
    assert.equal(taskkillPath({}), "taskkill.exe");
    assert.equal(taskkillPath({ SystemRoot: "relative" }), "taskkill.exe");
  });

  const observed = (platform: NodeJS.Platform, inactivityMs?: number) => {
    const { calls, deps } = record(platform);
    const child = Object.assign(new EventEmitter(), { pid: 42, exitCode: null as number | null, signalCode: null as NodeJS.Signals | null });
    let current = true;
    const events: string[] = [];
    const control = superviseProcess(child, {
      current: () => current, inactivityMs,
      onIdle: () => { events.push("inactivo"); control.stop(); },
      onUnconfirmed: () => events.push("incierto"),
    }, deps);
    return { child, calls, events, control, replace: () => { current = false; } };
  };

  it("un solo TERM y una sola escalada al grupo vigente; sin cierre, avisa en cinco segundos", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const s = observed("darwin");
    s.control.stop();
    s.control.stop();
    assert.deepEqual(s.calls, [["kill", -42, "SIGTERM"]]);
    t.mock.timers.tick(5_000);
    s.control.stop();
    t.mock.timers.tick(5_000);
    assert.deepEqual(s.calls, [["kill", -42, "SIGTERM"], ["kill", -42, "SIGKILL"]]);
    assert.deepEqual(s.events, ["incierto"]);
    s.control.dispose();
    assert.equal(s.child.listenerCount("exit"), 0);
  });

  it("salida, señal, PID cambiado o turno sustituido con el mismo PID impiden la escalada", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    type State = ReturnType<typeof observed>;
    const invalidations: Array<(s: State) => void> = [
      s => { s.child.exitCode = 0; },
      s => { s.child.signalCode = "SIGTERM"; },
      s => { s.child.emit("exit", 0); },
      s => { s.child.pid++; },
      s => s.replace(),
      s => s.control.dispose(),
    ];
    for (const invalidate of invalidations) {
      const s = observed("linux");
      s.control.stop();
      invalidate(s);
      t.mock.timers.tick(5_000);
      assert.deepEqual(s.calls, [["kill", -42, "SIGTERM"]]);
      s.control.dispose();
    }
    const exited = observed("darwin");
    exited.child.emit("exit", 0);
    exited.control.stop();
    t.mock.timers.tick(5_000);
    assert.deepEqual(exited.calls, []);
    assert.deepEqual(exited.events, ["incierto"], "faltaba el cierre de los pipes");
    exited.control.dispose();
  });

  it("Windows solicita taskkill una sola vez; el cierre cancela el aviso", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const s = observed("win32");
    s.control.stop();
    s.control.stop();
    t.mock.timers.tick(2_000);
    s.control.dispose();
    t.mock.timers.tick(5_000);
    assert.equal(s.calls.length, 1);
    assert.equal(s.calls[0]?.[0], "spawn");
    assert.deepEqual(s.events, []);
  });

  it("la actividad renueva el plazo y por defecto un turno silencioso continúa", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const enabled = observed("linux", 100);
    const disabled = observed("linux");
    disabled.control.activity();
    enabled.control.activity();
    t.mock.timers.tick(75);
    enabled.control.activity();
    t.mock.timers.tick(99);
    assert.deepEqual(enabled.events, []);
    t.mock.timers.tick(1);
    assert.deepEqual(enabled.events, ["inactivo"]);
    enabled.control.dispose();
    t.mock.timers.tick(60_000);
    assert.deepEqual(disabled.calls, []);
    assert.deepEqual(enabled.calls, [["kill", -42, "SIGTERM"]]);
    disabled.control.dispose();
  });
});

describe("lectura acotada de atajos", () => {
  it("archivo regular sí; enlace, carpeta y grande no", async () => {
    const dir = await mkdtemp(join(tmpdir(), "jav-proc-"));
    try {
      await writeFile(join(dir, "a.cmd"), NPM_SHIM);
      await symlink(join(dir, "a.cmd"), join(dir, "link.cmd"));
      await mkdir(join(dir, "d.cmd"));
      await writeFile(join(dir, "big.cmd"), "x".repeat(70 * 1024));
      assert.equal(readSmallText(join(dir, "a.cmd")), NPM_SHIM);
      assert.equal(readSmallText(join(dir, "link.cmd")), null);
      assert.equal(readSmallText(join(dir, "d.cmd")), null);
      assert.equal(readSmallText(join(dir, "big.cmd")), null);
      assert.equal(readSmallText(join(dir, "missing.cmd")), null);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
