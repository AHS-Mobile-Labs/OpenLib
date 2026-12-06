import test from "node:test";
import assert from "node:assert/strict";
import { setCreatorAttribution } from "../public/js/core/creator-attribution.js";

test("creator attribution keeps untrusted names as text and encodes the profile path", () => {
  const previousDocument = globalThis.document;
  const nodes = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "a");
      return {
        attributes: {},
        setAttribute(name, value) { this.attributes[name] = value; },
        textContent: ""
      };
    },
    createTextNode(value) { return { text: value }; }
  };
  const element = {
    set innerHTML(_) { throw new Error("HTML parsing is forbidden"); },
    replaceChildren(...children) { nodes.push(...children); }
  };
  try {
    const maliciousName = '<img src=x onerror=alert(1)>';
    setCreatorAttribution(element, "user/one", maliciousName);
    assert.equal(nodes[0].text, "Listed by contributor ");
    assert.equal(nodes[1].textContent, maliciousName);
    assert.equal(nodes[1].attributes.href, "/profile/user%2Fone");
  } finally {
    globalThis.document = previousDocument;
  }
});
