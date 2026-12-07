// Author: Grok
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { withWordBreaks } from "./table-selector";

function rendered(name: string) {
  const { container } = render(<strong>{withWordBreaks(name)}</strong>);
  const el = container.querySelector("strong")!;
  return { text: el.textContent, html: el.innerHTML };
}

describe("withWordBreaks", () => {
  it("offers breaks at camelCase boundaries without altering the name", () => {
    const { text, html } = rendered("activityCirclePreferences");
    expect(text).toBe("activityCirclePreferences");
    expect(html).toBe("activity<wbr>Circle<wbr>Preferences");
  });

  it("keeps a leading underscore attached to the first word", () => {
    expect(rendered("_dataMigrations").html).toBe("_data<wbr>Migrations");
  });

  it("leaves single-word names untouched and breaks after inner underscores", () => {
    expect(rendered("circles").html).toBe("circles");
    expect(rendered("circle_members").html).toBe("circle_<wbr>members");
  });
});
