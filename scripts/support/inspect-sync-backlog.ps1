[CmdletBinding()]
param(
    [string]$ProfileDirectory = (Join-Path $env:APPDATA 'Khaliduo'),
    [switch]$Summary
)

# Read-only support probe. No network, sign-in, replay, cleanup or image access.
# The installed database is copied through a shared read handle, inspected with
# Windows' SQLite in READONLY mode, then only this probe's temporary copy is removed.
# Output contains aggregate counts only: no names, IDs, tokens, payloads or paths.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (-not ('KhaliduoReadOnlySyncProbe' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class KhaliduoReadOnlySyncProbe {
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)]
    static extern int sqlite3_open_v2(byte[] path, out IntPtr db, int flags, IntPtr vfs);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)]
    static extern int sqlite3_close(IntPtr db);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)]
    static extern int sqlite3_prepare_v2(IntPtr db, byte[] sql, int length, out IntPtr statement, IntPtr tail);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)]
    static extern int sqlite3_step(IntPtr statement);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)]
    static extern int sqlite3_finalize(IntPtr statement);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)]
    static extern int sqlite3_column_count(IntPtr statement);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)]
    static extern IntPtr sqlite3_column_name(IntPtr statement, int column);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)]
    static extern IntPtr sqlite3_column_text(IntPtr statement, int column);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)]
    static extern int sqlite3_column_type(IntPtr statement, int column);
    [DllImport("winsqlite3.dll", CallingConvention=CallingConvention.Cdecl)]
    static extern long sqlite3_column_int64(IntPtr statement, int column);
    static byte[] Utf8(string value) { return Encoding.UTF8.GetBytes(value + "\0"); }
    static string ReadText(IntPtr pointer) {
        if (pointer == IntPtr.Zero) return null;
        int size = 0;
        while (Marshal.ReadByte(pointer, size) != 0) size++;
        byte[] bytes = new byte[size];
        Marshal.Copy(pointer, bytes, 0, size);
        return Encoding.UTF8.GetString(bytes);
    }
    public static IntPtr Open(string path) {
        IntPtr db;
        int code = sqlite3_open_v2(Utf8(path), out db, 1, IntPtr.Zero);
        if (code != 0) { if (db != IntPtr.Zero) sqlite3_close(db); throw new Exception("SQLite read-only open failed: " + code); }
        return db;
    }
    public static void Close(IntPtr db) { if (sqlite3_close(db) != 0) throw new Exception("SQLite close failed"); }
    public static List<Dictionary<string, object>> Query(IntPtr db, string sql) {
        IntPtr statement;
        int code = sqlite3_prepare_v2(db, Utf8(sql), -1, out statement, IntPtr.Zero);
        if (code != 0) throw new Exception("SQLite inspection failed: " + code);
        try {
            var rows = new List<Dictionary<string, object>>();
            while ((code = sqlite3_step(statement)) == 100) {
                var row = new Dictionary<string, object>();
                for (int i = 0; i < sqlite3_column_count(statement); i++) {
                    int type = sqlite3_column_type(statement, i);
                    object value = type == 5 ? null : type == 1 ? (object)sqlite3_column_int64(statement, i) : ReadText(sqlite3_column_text(statement, i));
                    row.Add(ReadText(sqlite3_column_name(statement, i)), value);
                }
                rows.Add(row);
            }
            if (code != 101) throw new Exception("SQLite inspection failed: " + code);
            return rows;
        } finally { sqlite3_finalize(statement); }
    }
}
'@
}

function Read-Query([string]$Sql) {
    [KhaliduoReadOnlySyncProbe]::Query($script:probeDatabase, $Sql)
}
function Read-Columns([string]$Table) {
    @(Read-Query "pragma table_info($Table)" | ForEach-Object { $_['name'] })
}
function Get-OwnerBucket($RowOwner) {
    if ([string]::IsNullOrEmpty([string]$RowOwner)) { return 'unverified' }
    if ($script:currentOwner -and $RowOwner -ceq $script:currentOwner) { return 'current_sign_in' }
    return 'earlier_sign_in'
}

$profile = [IO.Path]::GetFullPath($ProfileDirectory)
$source = Join-Path $profile 'offline.sqlite'
if (-not [IO.File]::Exists($source)) { throw 'The installed offline database was not found. Nothing was changed.' }
$script:currentOwner = $null
$identityPath = Join-Path $profile 'identity.json'
if ([IO.File]::Exists($identityPath)) {
    $identity = [IO.File]::ReadAllText($identityPath) | ConvertFrom-Json
    $ids = @('companyId', 'employeeId', 'deviceId') | ForEach-Object {
        $property = $identity.PSObject.Properties[$_]
        if ($property) { [string]$property.Value } else { '' }
    }
    $valid = @($ids | Where-Object { $parsed = [Guid]::Empty; -not [Guid]::TryParse($_, [ref]$parsed) }).Count -eq 0
    if ($valid) { $script:currentOwner = ConvertTo-Json -InputObject @($ids) -Compress }
    $identity = $null
}

$temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$temporary = Join-Path $temporaryRoot ('khaliduo-readonly-sync-' + [Guid]::NewGuid().ToString('N'))
$null = [IO.Directory]::CreateDirectory($temporary)
$snapshot = Join-Path $temporary 'snapshot.sqlite'
$script:probeDatabase = [IntPtr]::Zero
try {
    $share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
    $reader = [IO.File]::Open($source, [IO.FileMode]::Open, [IO.FileAccess]::Read, $share)
    try {
        $writer = [IO.File]::Open($snapshot, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        try { $reader.CopyTo($writer) } finally { $writer.Dispose() }
    } finally { $reader.Dispose() }
    $script:probeDatabase = [KhaliduoReadOnlySyncProbe]::Open($snapshot)
    $tables = @(Read-Query "select name from sqlite_master where type='table'" | ForEach-Object { $_['name'] })
    $groups = @()
    foreach ($table in @('pending_events', 'pending_screenshots', 'local_sessions')) {
        if ($table -notin $tables) { continue }
        $columns = @(Read-Columns $table)
        $ownerExpression = 'null'
        if ('owner_key' -in $columns) { $ownerExpression = 'owner_key' }
        $condition = "status in ('pending','failed')"
        if ($table -eq 'local_sessions') { $condition = 'synced_at is null' }
        foreach ($row in @(Read-Query "select $ownerExpression as owner_key, count(*) as count from $table where $condition group by $ownerExpression")) {
            $groups += [ordered]@{ kind = $table; ownership = (Get-OwnerBucket $row['owner_key']); count = $row['count'] }
        }
    }
    $references = [ordered]@{ inspected = 0; with_server_session = 0; with_local_session = 0; without_session_reference = 0; unreadable_metadata = 0; scan_limit = 1000 }
    if ('pending_screenshots' -in $tables -and 'owner_key' -in @(Read-Columns 'pending_screenshots')) {
        foreach ($row in @(Read-Query "select metadata_json from pending_screenshots where owner_key is null and status in ('pending','failed') order by rowid limit 1000")) {
            $references.inspected++
            try {
                $metadata = $row['metadata_json'] | ConvertFrom-Json
                $serverRef = $metadata.PSObject.Properties['sessionId']
                $localRef = $metadata.PSObject.Properties['localSessionId']
                if ($serverRef -and $serverRef.Value) { $references.with_server_session++ }
                elseif ($localRef -and $localRef.Value) { $references.with_local_session++ }
                else { $references.without_session_reference++ }
            } catch { $references.unreadable_metadata++ }
        }
    }
    $report = [ordered]@{
        schema_version = 1
        read_only = $true
        has_current_sign_in = [bool]$script:currentOwner
        pending_record_groups = @($groups)
        unverified_screenshot_references = $references
        recovery_performed = $false
    }
    $json = ConvertTo-Json -InputObject $report -Depth 6
    if ($Summary) {
        $totals = @{ current_sign_in = 0; earlier_sign_in = 0; unverified = 0 }
        $unknown = @{ pending_events = 0; pending_screenshots = 0; local_sessions = 0 }
        foreach ($group in $groups) {
            $totals[$group.ownership] += $group.count
            if ($group.ownership -eq 'unverified') { $unknown[$group.kind] += $group.count }
        }
        Write-Output ("KH_SYNC CURRENT={0} PREVIOUS={1} UNKNOWN={2} E={3} P={4} S={5} SR={6} LR={7} NR={8} BAD={9}" -f
            $totals.current_sign_in, $totals.earlier_sign_in, $totals.unverified,
            $unknown.pending_events, $unknown.pending_screenshots, $unknown.local_sessions,
            $references.with_server_session, $references.with_local_session,
            $references.without_session_reference, $references.unreadable_metadata)
    } else {
        Write-Output $json
    }
} finally {
    if ($script:probeDatabase -ne [IntPtr]::Zero) { [KhaliduoReadOnlySyncProbe]::Close($script:probeDatabase) }
    # Delete only the exact temporary artifacts created by this invocation.
    # Never run recursive deletion against a profile or a computed source path.
    if ([IO.Path]::GetDirectoryName($temporary) -ne $temporaryRoot.TrimEnd('\')) { throw 'Temporary path verification failed.' }
    if ([IO.File]::Exists($snapshot)) { [IO.File]::Delete($snapshot) }
    [IO.Directory]::Delete($temporary, $false)
}
