export function setCreatorAttribution(element, uid, displayName) {
  if (!element || !uid || !displayName) return;
  const link = document.createElement("a");
  link.setAttribute("href", `/profile/${encodeURIComponent(uid)}`);
  link.textContent = displayName;
  element.replaceChildren(document.createTextNode("Listed by contributor "), link);
}
