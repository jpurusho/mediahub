# mDNS Error Fix - EHOSTUNREACH 224.0.0.251:5353

## Problem
MediaHub was crashing with an uncaught exception when the Bonjour/mDNS service (used for peer discovery) couldn't reach the multicast DNS address 224.0.0.251:5353. This happens when:
- mDNS is blocked by firewalls
- Network doesn't support multicast
- VPN or corporate network restrictions

The app would show a JavaScript error dialog and become unresponsive, requiring Activity Monitor to force quit.

## Solution
Added comprehensive error handling across three layers:

### 1. **SyncDiscovery Service** (`desktop/services/sync/sync-discovery.ts`)
- Wrapped all Bonjour operations in try-catch blocks
- Added error event handlers for Bonjour instance and underlying mDNS socket
- Tracks `mdnsAvailable` state to gracefully disable peer discovery
- Emits `mdns-unavailable` event when network errors occur
- Added `isMdnsAvailable()` method to check status

### 2. **SyncManager** (`desktop/services/sync/sync-manager.ts`)
- Wrapped discovery startup in try-catch
- Listens for `mdns-unavailable` event and logs helpful messages
- App continues to function even if peer discovery fails

### 3. **Global Process Handlers** (`desktop/index.ts`)
- Added `uncaughtException` handler to catch any unhandled errors
- Added `unhandledRejection` handler for promise rejections
- Specifically checks for network errors (EHOSTUNREACH, ENETUNREACH, dgram)
- Shows user-friendly dialog for non-network errors
- **Prevents app crash** - app continues running

## Behavior After Fix
When mDNS is unavailable:
1. App logs warning to sync log: "mDNS not available on this network"
2. Peer discovery is disabled
3. App continues to run normally
4. Users can still use all other features
5. Manual peer connection (IP:port) still works if implemented

## Testing
To verify the fix:
1. Build and run the app: `npm run build && npm start`
2. The app should start without errors
3. Check the sync log at `~/Downloads/ytd-sync.log` for messages
4. App should remain responsive

## Network Error Types Handled
- `EHOSTUNREACH` - Host is unreachable
- `ENETUNREACH` - Network is unreachable  
- `EADDRNOTAVAIL` - Address not available
- Any errors from dgram (UDP socket) module
