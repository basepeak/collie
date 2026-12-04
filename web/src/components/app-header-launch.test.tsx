import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, describe, expect, it } from "vitest";

import { setLaunch } from "@/lib/launch-pane";
import { ROOT_ROUTE_ID } from "@/lib/route-data";
import { AppHeaderHost } from "./app-header";

// THE HEADER'S JUMP TO THE LAUNCH SESSION (fork): one tap from every screen to the session this device opens on
// launch; nothing while none is set, and nothing on that session's own screen.

afterEach(() => setLaunch(null));

function mount(initial: string) {
  const router = createMemoryRouter(
    [
      {
        id: ROOT_ROUTE_ID,
        path: "/",
        element: (
          <AppHeaderHost bridge="connected" error={false}>
            <Outlet />
          </AppHeaderHost>
        ),
        children: [
          { index: true, element: <p>dashboard</p> },
          { path: "pane/:paneId", element: <p>pane</p> },
        ],
      },
    ],
    { initialEntries: [initial] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const jump = () => screen.queryByRole("button", { name: "Open the launch session" });

describe("the launch jump in the header", () => {
  it("is not drawn while no session is set to open on launch", () => {
    mount("/");
    expect(jump()).toBeNull();
  });

  it("opens the launch session from another screen, and is gone on that session's own screen", async () => {
    act(() => setLaunch("/pane/conv-1?s=assistant"));
    const router = mount("/pane/w1%3Ap1");
    await userEvent.setup().click(jump()!);
    expect(router.state.location.pathname + router.state.location.search).toBe("/pane/conv-1?s=assistant");
    expect(jump()).toBeNull();
  });
});
