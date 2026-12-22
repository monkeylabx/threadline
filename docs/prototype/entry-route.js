// Select the confirmed V35 desktop demo without overriding explicit review routes.
function resolvePrototypeEntry(search) {
  const params = new URLSearchParams(search);
  const explicitV34 = params.get("ui") === "v34";
  const explicitRoute = params.has("prototype") || params.has("modal") || params.has("view")
    || (params.has("screen") && params.get("screen") !== "channel")
    || explicitV34;
  if (explicitRoute) {
    if (explicitV34 && !params.has("prototype")) {
      params.set("screen", "channel");
      params.set("prototype", "im-agent-fusion");
      params.set("variant", "A");
    }
    return params;
  }
  params.set("screen", "channel");
  params.set("prototype", "v35");
  params.set("ui", "v35");
  return params;
}
