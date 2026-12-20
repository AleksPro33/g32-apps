# BMRMODZ Notification Tool v0.1.2

Central, experimental KOMBI notification display tool for iDrive 7 MGU. DPF and future apps call `require('./kit/notification-tool').show(app, segments, options)`. Text rasterization happens in the shared client (using MGU Canvas/font atlas); the HU tool receives only rendered RGBA and controls time, blink, repeat and cleanup. DPF no longer opens cluster-render itself.

## API
```js
const notify=require('./kit/notification-tool');
notify.show('dpf',[
  {text:'DPF Regeneration: ',color:'#ffffff'},
  {text:'Started',color:'#ff2a2a'}
],{panelConsent:true,durationMs:3000,blinkMs:500,repeat:1,repeatIntervalMs:0});
```
App sends localized message segments, not locale keys. Inputs: durationMs 500–15000; blinkMs 0 (solid) or 1–3000; repeat 1–10; repeatIntervalMs 0–60000. Total run limited to 120 seconds. One active message; concurrent requests respond `{ok:false,error:'busy'}`. App must inspect the response. HU socket `/run/bmrmodz-notification/ctl.sock`. Renderer `/dev/shm/cluster-render/render.sock`. Tool owns panel x745 y539 430x76 and calls `drop` on completion.

## G32 6U3

A caller must have explicit panel consent. The client sends `panelConsent:true` for a manual preview or when the user has enabled the new `regenClusterPanel` switch. Automatic alerts default to off, including on upgrade. Legacy clients with no consent flag receive `panel_consent_required`. A temporary overlay can cover the stock trip computer or media widget. Restoration of stock content still needs vehicle validation. HUD is unsupported.

The service relies on a working [Cluster renderer protocol 1](https://github.com/robertnisipeanu/idrive-apps/blob/f475a8e69da684f6adccdadb01e07089a3a56d17/native/cluster-render/PROTOCOL.md#service-to-client). The reference source is 0.10.0. The earliest compatible release is unknown, so the service checks the socket, handshake, panel geometry and state during each request. The GPU version alone cannot establish this capability. With missing, unverified, occupied or unsupported panel state the service declines or drops its layer. It never requests exclusive use or contention.

`renderer_layer_ready` means the frame write completed and the renderer reported the expected layer shown and its panel rendering verified. `displayConfirmed:false` always applies. No independent physical-display acknowledgement is available. The response describes initial acceptance only. A later loss of ownership stops the remaining blinks.

## Testing

From the repository root, run `bash tests-dpf/verify.sh` with local Unix socket access. All tests are offline with synthetic messages. This build has no real KOMBI or HUD confirmation.
