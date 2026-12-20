---
name: structural-search
description: Use structural search for codemods, syntax-shape bans, or multi-file renames where regex cannot distinguish code structure.
---

# Structural search

Use ast-grep for syntax-sensitive matching of calls, nested expressions and repeated code shapes across files. Prefer grep for literal text and filenames. Check symbol identity with a language server or Serena when available.

1. Check `ast-grep --version` or verify that `sg` is ast-grep before using the examples below.
   If neither is installed and package downloads are allowed, replace `sg` with
   `npx --yes --package=@ast-grep/cli@0.51.4 ast-grep`. Otherwise report that structural matching is unavailable.
2. Before adding an ast-grep rule, check whether the project's existing linter
   already enforces the rule. Reuse its rule rather than duplicating enforcement.
3. Search before rewriting, constrain the language and paths, and inspect matches:

   ```sh
   sg run -p 'console.log($$$ARGS)' -l typescript src/
   sg run -p 'oldApi($ARG)' -l javascript src/
   ```

   Invoke `sg run -p '<pattern>' -l <lang>`. Single quotes preserve
   metavariables such as `$ARG` and `$$$ARGS` from shell expansion.
4. For a syntax-shape ban not covered by the linter, write a focused YAML rule,
   then scan with that rule or the project's existing ast-grep configuration:

   ```sh
   sg scan --rule rules/no-legacy-api.yml src/
   sg scan
   ```

   `sg scan` requires project configuration (normally `sgconfig.yml`). Follow
   existing rule conventions and cover allowed as well as forbidden examples.
5. For codemods or multi-file renames, review the proposed diff before applying
   changes. Verify symbol identity by checking imports,
   shadowing, and references. Run the affected tests and linter afterward.
