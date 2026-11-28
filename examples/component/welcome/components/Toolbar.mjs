export default class Toolbar {
    async start(context) {
        const state = await context.storage.get();
        if (!state.visible) return;
        const badge = document.createElement("div");
        badge.textContent = "IrisLoader · Component";
        Object.assign(badge.style, { position: "fixed", bottom: "12px", right: "12px", padding: "6px 12px", background: "#6750a4", color: "white", borderRadius: "12px", zIndex: "9999", pointerEvents: "none", font: "12px sans-serif" });
        document.body.append(badge);
        context.onDispose(() => badge.remove());
    }
}
