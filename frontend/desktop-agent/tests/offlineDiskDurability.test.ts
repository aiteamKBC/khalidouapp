import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { databaseContext,functions,evaluate,cleanupTemporaryDirectories } from './support/mainHarness.ts';

test("durable offline work, events and images survive disk reopen until acknowledgement", async () => { try {
 const c:any=await databaseContext();
 const at='2026-11-29T09:00:00Z';
 c.createLocalTrackingSession({sessionId:'local',deviceId:'device',startedAt:at,status:'active'});
 c.checkpointLocalTrackingSession({sessionId:'local',status:'active',activeSeconds:600,idleSeconds:60,checkpointAt:'2026-11-29T09:11:00Z'});
 c.closeLocalTrackingSession({sessionId:'local',endedAt:'2026-11-29T09:11:00Z',status:'ended',activeSeconds:600,idleSeconds:60});
 c.enqueuePendingEvent({id:'saved-event',method:'POST',endpoint:'/agent/sessions/server/heartbeat',
  payload:{timestamp:at,active_seconds:600,idle_seconds:60},idempotencyKey:'saved-event'});
 c.markPendingEventFailed('saved-event',1);
 functions(c,'getPendingScreenshotDirectory','removeOwnedScreenshotFile','cleanupTerminalScreenshotFiles');
 const imageDirectory=c.getPendingScreenshotDirectory();
 fs.mkdirSync(imageDirectory,{recursive:true});
 const imageFile=path.join(imageDirectory,'synthetic-offline-image.jpg');
 fs.writeFileSync(imageFile,Buffer.from('synthetic test image; not a captured employee image'));
 c.enqueuePendingScreenshot({screenshotId:'saved-image',metadata:{capturedAt:at,localSessionId:'local'},filePath:imageFile});
 const sqlite=path.join(c.testDirectory,'offline.sqlite');
 assert.ok(fs.statSync(sqlite).size>0);
 evaluate(c,'database.close(); database = null;');
 await c.initializeLocalDatabase();
 const events=c.getDuePendingEvents(25,{force:true});
 assert.equal(events.length,1);
 assert.equal(JSON.parse(events[0].payloadJson).timestamp,at);
 assert.equal(c.getDuePendingScreenshots(10,{force:true}).length,1);
 const sessions=c.getPendingLocalTrackingSessions('device');
 assert.equal(sessions.length,1);
 assert.equal(sessions[0].activeSeconds,600);
 assert.equal(sessions[0].idleSeconds,60);
 assert.ok(fs.existsSync(imageFile));
 // Simulate successful server acknowledgements; the separate real HTTP/chaos
 // suite exercises delivery. These calls are the actual post-ack cleanup path.
 c.markLocalTrackingSessionSynced('local',undefined,'server');
 c.markPendingEventUploaded('saved-event');
 c.markPendingScreenshotUploaded('saved-image');
 c.cleanupTerminalScreenshotFiles();
 assert.equal(fs.existsSync(imageFile),false);
 evaluate(c,'database.close(); database = null;');
 await c.initializeLocalDatabase();
 assert.equal(c.getDuePendingEvents(25,{force:true}).length,0);
 assert.equal(c.getDuePendingScreenshots(10,{force:true}).length,0);
 assert.equal(c.getPendingLocalTrackingSessions('device').length,0);

} finally { cleanupTemporaryDirectories(); } });

