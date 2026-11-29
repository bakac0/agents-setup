---
name: structural-search
description: Use structural search for codemods, syntax-shape bans, or multi-file renames where regex cannot distinguish code structure.
---

# Structural search

Use ast-grep when matching syntax matters: calls with particular arguments,
nested expressions, or repeated code shapes across files. Use grep for literal
text, filenames, comments, and simple discovery; use Serena's reference-aware
rename for symbol identity rather than treating every matching name as a symbol.

1. Inspect `sg --help` and the relevant subcommand help for the installed version.
   If `sg` names another program, use `ast-grep` instead.
2. Before adding an ast-grep rule, check whether the project's existing linter
   already enforces the rule. Reuse its rule rather than duplicating enforcement.
3. Search before rewriting, constrain the language and paths, and inspect matches:

   ```sh
   sg run -p 'console.log($$$ARGS)' -l typescript src/
   sg run -p 'oldApi($ARG)' -l javascript src/
   ```

   General form: `sg run -p '<pattern>' -l <lang>`. Single quotes preserve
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
   changes. Structural matches alone do not prove symbol identity; verify imports,
   shadowing, and references. Run the affected tests and linter afterward.
