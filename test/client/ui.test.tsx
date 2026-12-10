import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Badge } from "../../src/client/components/ui/badge";
import { Card, CardAction, CardFooter } from "../../src/client/components/ui/card";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "../../src/client/components/ui/native-select";
import { Table, TableCaption, TableFooter } from "../../src/client/components/ui/table";

// The app doesn't use these parts of the vendored shadcn/ui components yet;
// this keeps them working (and covered) for when it does.
it("renders the shadcn/ui parts the app doesn't use yet", () => {
  render(
    <>
      <Badge asChild>
        <a href="/x">Linked badge</a>
      </Badge>
      <Card>
        <CardAction>Action</CardAction>
        <CardFooter>Footer</CardFooter>
      </Card>
      <NativeSelect aria-label="Grouped" defaultValue="a">
        <NativeSelectOptGroup label="Group">
          <NativeSelectOption value="a">A</NativeSelectOption>
        </NativeSelectOptGroup>
      </NativeSelect>
      <Table>
        <TableCaption>Caption</TableCaption>
        <TableFooter />
      </Table>
    </>,
  );
  expect(screen.getByRole("link", { name: "Linked badge" }).dataset.slot).toBe("badge");
  expect(screen.getByText("Action").dataset.slot).toBe("card-action");
  expect(screen.getByText("Footer").dataset.slot).toBe("card-footer");
  expect(screen.getByRole("group", { name: "Group" }).dataset.slot).toBe("native-select-optgroup");
  expect(screen.getByText("Caption").dataset.slot).toBe("table-caption");
  expect(document.querySelector("tfoot")!.dataset.slot).toBe("table-footer");
});
