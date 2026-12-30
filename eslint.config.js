// ESLint (flat config) con typescript-eslint.
// El repo compila con TypeScript 7 nativo (`@typescript/native`, binario `tsc`); typescript-eslint necesita la
// API JS de TypeScript 6, que llega por el alias `typescript` → `@typescript/typescript6` (mismo patrón que usa
// el propio repo de typescript-eslint). No es el compilador del proyecto: solo lo usa el lint.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

/** Globales de Node para los pocos `.mjs` del repo (los `.ts` los resuelve TypeScript). */
const NODE_GLOBALS = Object.fromEntries(
  ["process", "console", "performance", "URL", "URLSearchParams", "Buffer", "fetch", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "AbortController", "TextEncoder", "TextDecoder"].map((name) => [name, "readonly"]),
);

export default tseslint.config(
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "build/**",
      "release/**",
      "release-nightly/**",
      "documents/**",
      ".factory/**",
      ".claude/worktrees/**",
      ".untangle/**",
      ".context/**",
      "extension/out/**",
      "extension/dist/**",
      // Generados por scripts (no se editan a mano).
      "**/*.gen.ts",
      "src/core/render/iconsets/**",
      "src/core/library/generated/**",
      // Fuentes Arc adaptadas con hashes verificados en PROVENANCE.json: editarlas para el lint rompe la verificación.
      "src/editor/ui/arc/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Los validadores rechazan caracteres de control a propósito (core/model/safe.ts, text.ts…).
      "no-control-regex": "off",
      // `let { doc, id } = …` con solo una reasignada y `let x;` leída por closures antes de asignarse son legítimos.
      "prefer-const": ["error", { destructuring: "all", ignoreReadBeforeAssign: true }],
      // `catch {}` vacío es intencionado (limpieza best-effort); otros bloques vacíos siguen avisando.
      "no-empty": ["error", { allowEmptyCatch: true }],
      // Espacios finos/NBSP en literales de copy y regex son deliberados.
      "no-irregular-whitespace": ["error", { skipStrings: true, skipRegExps: true, skipTemplates: true, skipJSXText: true, skipComments: true }],
      "@typescript-eslint/no-unused-expressions": ["error", { allowShortCircuit: true, allowTernary: true, allowTaggedTemplates: true }],
      // Muchos aciertos heredados (~170): aviso hasta limpiarlos por áreas; `_` marca lo ignorado a propósito.
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none", ignoreRestSiblings: true }],
      // AGENTS.md: sin `any` salvo eventos JSON externos. Hay ~30 en scripts/pruebas con su comentario; aviso.
      "@typescript-eslint/no-explicit-any": "warn",
      // Reglas nuevas de ESLint 10 con aciertos heredados; aviso para no reescribir decenas de archivos de golpe.
      "no-useless-assignment": "warn",
      "preserve-caught-error": "warn",
      "no-useless-escape": "warn",
      "no-regex-spaces": "warn",
    },
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    languageOptions: {
      // Lint con tipos solo para no-floating-promises: ~25 s en todo el repo, asumible.
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // TypeScript ya comprueba identificadores (recomendación de typescript-eslint).
      "no-undef": "off",
      // Una promesa suelta pierde su rechazo; lo deliberado se marca con `void`.
      // `test()`/`describe()` de node:test devuelven promesas que el runner ya espera.
      "@typescript-eslint/no-floating-promises": [
        "error",
        { allowForKnownSafeCalls: [{ from: "package", package: "node:test", name: ["test", "it", "describe", "suite", "before", "after", "beforeEach", "afterEach"] }] },
      ],
    },
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: { globals: NODE_GLOBALS },
  },
  {
    // Solo el editor usa React: `core/library` tiene constructores llamados `use(...)` que no son hooks.
    files: ["src/editor/**/*.{ts,tsx}", "extension/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
);
