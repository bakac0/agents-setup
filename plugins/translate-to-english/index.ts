import { Plugin } from "@opencode/plugin"
import { readFileSync } from "node:fs"
import { createPromptHandler } from "./lib.mjs"

// OpenCode v2 prompt admission only. Never translate responses, tool output or history.
export default Plugin.define({
  id: "translate-to-english",
  async setup(ctx) {
    let config
    try {
      const parsed = JSON.parse(readFileSync(new URL("./config.json", import.meta.url), "utf8").replace(/^\uFEFF/, ""))
      config = parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? { ...parsed, ...ctx.options } : parsed
    } catch {
      console.warn("INVALID_CONFIG", "unknown", 0)
      return
    }
    const handler = createPromptHandler({
      config,
      generate: (request, options) => ctx.generate.text(request, options),
    })
    if (!handler) return
    try {
      const registration = await ctx.session.hook("prompt", handler)
      return () => registration?.dispose()
    } catch {
      console.warn("HOOK_REGISTRATION_ERROR", config.model, 0)
      return
    }
  },
})
