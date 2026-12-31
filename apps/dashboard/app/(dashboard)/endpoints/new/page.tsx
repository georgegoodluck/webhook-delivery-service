import type { Metadata } from "next";
import { ActionForm } from "@/components/action-form";
import { EndpointFields } from "@/components/endpoint-fields";
import { createEndpointAction } from "@/lib/actions";
import { getWorkspace } from "@/lib/api";

export const metadata: Metadata = { title: "Add endpoint" };

export default async function NewEndpoint() {
  const workspace = await getWorkspace();
  return (
    <div className="max-w-xl">
      <h1 className="mb-5 text-xl font-semibold">Add endpoint</h1>
      {workspace.kind === "demo" && (
        <p className="mb-4 text-sm text-muted">
          A demo can only send to its built-in receivers. Copy the URL of an existing endpoint to
          add another like it.
        </p>
      )}
      <div className="panel p-5">
        <ActionForm action={createEndpointAction} submit="Add endpoint">
          <EndpointFields />
        </ActionForm>
      </div>
    </div>
  );
}
