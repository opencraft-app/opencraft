import type { IncomingMessage, ServerResponse } from "node:http";
import { parsePermissionModeProfileId } from "@opencraft/appserver-protocol";
import type { HostInputPort } from "@opencraft/appserver-protocol/host-inputs";

/** Private loopback Host lane. It is never forwarded by the browser RPC proxy. */
export async function handleHostInput(request: IncomingMessage, response: ServerResponse, token: string, inputs: HostInputPort,
  authorize: ((threadId: string, inputId: string) => boolean | Promise<boolean>) | undefined, ownerReceipts?: {run<T>(operation:()=>Promise<T>,reconciliation?:boolean):Promise<T>;beginReceipt(request:unknown):((packet:Record<string,unknown>)=>unknown)|Promise<(packet:Record<string,unknown>)=>unknown>;acknowledgeReceipt(input:unknown):void|Promise<void>}): Promise<void> {
  const send = (status: number, value: unknown) => { response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify(value)); };
  if (request.headers.origin !== undefined || request.headers.authorization !== `Bearer ${token}`) { send(403, { error: "denied" }); return; }
  if (request.method !== "POST" || request.headers["content-type"]?.split(";")[0] !== "application/json") { send(405, { error: "invalid_request" }); return; }
  try {
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of request) { size += Buffer.byteLength(chunk); if (size > 32_768) { send(413, { error: "body_too_large" }); return; } chunks.push(Buffer.from(chunk)); }
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (body?.action === "ack" && ownerReceipts) { await ownerReceipts.acknowledgeReceipt(body.ownerReceipt);send(200,{accepted:true});return; }
    if (!body || typeof body !== "object" || Array.isArray(body)
      || typeof body.threadId !== "string" || !body.threadId || body.threadId.length > 512) {
      send(400, { error: "invalid_input" }); return;
    }
    if (body.action === "policy") {
      if (Object.keys(body).some(key => !["action", "threadId", "legacyPermission"].includes(key)) || !inputs.policy
        || (body.legacyPermission !== undefined && (typeof body.legacyPermission !== "string" || !parsePermissionModeProfileId(body.legacyPermission)))) {
        send(400, { error: "invalid_input" }); return;
      }
      const read = () => inputs.policy!(body.threadId, body.legacyPermission);
      send(200, { policy: await (ownerReceipts ? ownerReceipts.run(read, true) : read()) });
      return;
    }
    const fields = body.action === "receipt" ? ["includeCompletion"] : body.action === "settle" ? [] : ["text", "permissionSnapshot", "releaseSmoke", "maintenanceTurnId"];
    if (Object.keys(body).some(key => !["action", "threadId", "inputId", ...fields].includes(key))
      || typeof body.inputId !== "string" || body.inputId.length > 512 || !(body.inputId.startsWith("actor-input:") || /^maintenance:[a-f0-9]{64}$/u.test(body.inputId))
      || !["receipt", "settle", "submit"].includes(body.action)
      || body.action === "settle" && (!inputs.settleMaintenance || !/^maintenance:[a-f0-9]{64}$/u.test(body.inputId))
      || body.includeCompletion !== undefined && body.includeCompletion !== true
      || body.releaseSmoke !== undefined && body.releaseSmoke !== true
      || body.action === "submit" && (body.inputId.startsWith("maintenance:") !== (body.maintenanceTurnId !== undefined)
        || body.maintenanceTurnId !== undefined && (typeof body.maintenanceTurnId !== "string" || !body.maintenanceTurnId || body.maintenanceTurnId.length > 512))
      || body.action === "submit" && (typeof body.text !== "string" || !body.text.length
        || body.permissionSnapshot !== undefined && (typeof body.permissionSnapshot !== "string" || !/^[a-f0-9]{64}$/u.test(body.permissionSnapshot)))) {
      send(400, { error: "invalid_input" }); return;
    }
    const execute = async () => {
    const finish = body.action === "submit" ? await ownerReceipts?.beginReceipt(body) : undefined;
    const receipt = body.action === "settle" ? await inputs.settleMaintenance!(body.threadId, body.inputId)
      : body.action === "receipt" ? await inputs.receipt(body.threadId, body.inputId, body.includeCompletion)
      : await inputs.submit(body.threadId, body.inputId, body.text, () => authorize?.(body.threadId, body.inputId) ?? false, body.permissionSnapshot, body.releaseSmoke, body.maintenanceTurnId);
    const result = {receipt};
    send(200, {...result,...(finish ? {ownerReceipt:await finish(result)} : {})});
    };
    if(ownerReceipts) await ownerReceipts.run(execute,body.action === "receipt");else await execute();
  } catch { send(503, { error: "input_outcome_unknown" }); }
}
