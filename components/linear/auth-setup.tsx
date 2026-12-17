import { useState, type FormEvent } from "react";
import {
  UrlLink,
  experimental_copyToClipboard as copyToClipboard,
  experimental_useRpcQuery as useRpcQuery,
  useBbNavigate,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { rpcContract } from "@/lib/contract";
import type { AuthMode } from "@/lib/types";

export function AuthSetupPanel({
  compact = false,
  onConnected,
}: {
  compact?: boolean;
  onConnected?: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const authQuery = useRpcQuery({
    contract: rpcContract,
    method: "auth_status",
    input: null,
  });

  useRealtime("auth-changed", () => {
    void authQuery.refetch();
  });

  const status = authQuery.data;
  const [selectedTab, setSelectedTab] = useState<AuthMode | null>(null);
  const activeTab: AuthMode = selectedTab ?? status?.authMode ?? "api-key";

  const [apiKeyInput, setApiKeyInput] = useState("");
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [oauthRedirectOverride, setOauthRedirectOverride] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const handleSaveApiKey = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed) return;
    setBusy("api-key");
    try {
      const result = await rpc.call("auth_save_api_key", { apiKey: trimmed });
      if (result.ok) {
        setApiKeyInput("");
        toast.success(
          `Connected to ${result.viewer?.organizationName ?? "Linear"} as ${result.viewer?.displayName ?? "user"}`,
        );
        await authQuery.refetch();
        onConnected?.();
      } else {
        toast.error(result.error || "API key verification failed");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const handleSaveOAuthConfig = async (event: FormEvent) => {
    event.preventDefault();
    const clientId = oauthClientId.trim();
    if (!clientId) {
      toast.error("Enter your Linear OAuth Client ID");
      return;
    }
    setBusy("oauth-save");
    try {
      await rpc.call("auth_save_oauth_config", {
        clientId,
        ...(oauthClientSecret.trim() ? { clientSecret: oauthClientSecret.trim() } : {}),
        ...(oauthRedirectOverride.trim() ? { redirectUri: oauthRedirectOverride.trim() } : {}),
      });
      setOauthClientSecret("");
      toast.success("OAuth2 configuration saved. Click Sign in with Linear to authorize.");
      await authQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const handleStartOAuth = async () => {
    setBusy("oauth-start");
    try {
      const { authorizeUrl } = await rpc.call("auth_oauth_start", null);
      const opened = navigate.openUrl(authorizeUrl);
      if (!opened) {
        toast.info("Open the Linear authorization URL in your browser to finish sign-in.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnectOAuth = async () => {
    setBusy("oauth-disconnect");
    try {
      await rpc.call("auth_oauth_disconnect", null);
      toast.success("Disconnected Linear OAuth session");
      await authQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const handleTest = async () => {
    setBusy("test");
    try {
      const result = await rpc.call("auth_test", null);
      if (result.ok) {
        toast.success(
          `Connected to ${result.viewer?.organizationName ?? "Linear"} (${result.viewer?.displayName ?? "verified"})`,
        );
        await authQuery.refetch();
      } else {
        toast.error(result.error || "Connection test failed");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const handleSync = async () => {
    setBusy("sync");
    try {
      const res = await rpc.call("issues_sync", null);
      toast.success(`Synced ${res.teamCount} teams and ${res.issueCount} issues`);
      await authQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const handleCopyRedirectUri = async () => {
    if (!status?.oauthRedirectUri) return;
    const copied = await copyToClipboard({ text: status.oauthRedirectUri });
    if (copied) toast.success("Copied OAuth callback URL");
    else toast.error("Failed to copy callback URL");
  };

  const handleTabChange = (next: string) => {
    const mode: AuthMode = next === "oauth" ? "oauth" : "api-key";
    setSelectedTab(mode);
    if (status && status.authMode !== mode) {
      void rpc.call("auth_set_mode", { authMode: mode }).then(() => authQuery.refetch(), () => {});
    }
  };

  return (
    <Card className={compact ? "border-border bg-card" : "mx-auto w-full max-w-2xl border-border bg-card"}>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Linear Connection</CardTitle>
            <CardDescription className="mt-1">
              Connect with a Personal API Key for instant setup, or configure a Linear OAuth2 app.
            </CardDescription>
          </div>
          {status ? (
            <Badge variant={status.connected ? "default" : "secondary"}>
              {status.connected ? "Connected" : "Not connected"}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {status?.connected ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm">
            <div className="min-w-0 space-y-0.5">
              <div className="font-medium text-foreground">
                {status.viewer
                  ? `${status.viewer.displayName} · ${status.viewer.organizationName}`
                  : status.authMode === "oauth"
                    ? "Authorized via Linear OAuth2"
                    : "Configured via Personal API Key"}
              </div>
              <div className="text-xs text-muted-foreground">
                Mode: {status.authMode === "oauth" ? "OAuth2" : "Personal API Key"}
                {status.lastSyncedAt ? ` · Last synced ${new Date(status.lastSyncedAt).toLocaleTimeString()}` : ""}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={handleTest}
              >
                <Icon name="Check" className="size-3.5" />
                Test
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={handleSync}
              >
                <Icon name="RefreshCw" className="size-3.5" />
                Sync
              </Button>
            </div>
          </div>
        ) : null}

        {status?.lastError ? (
          <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {status.lastError}
          </div>
        ) : null}

        <Tabs value={activeTab} onValueChange={handleTabChange}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="api-key">Personal API Key</TabsTrigger>
            <TabsTrigger value="oauth">OAuth2 App</TabsTrigger>
          </TabsList>

          <TabsContent value="api-key" className="mt-4 space-y-3">
            <p className="text-xs text-muted-foreground">
              Create a personal key in{" "}
              <UrlLink
                href="https://linear.app/settings/account/security"
                className="underline underline-offset-2 hover:text-foreground"
              >
                Linear Settings → Account → Security &amp; access
              </UrlLink>{" "}
              and paste it below. Stored securely on the BB server only.
            </p>
            <form onSubmit={handleSaveApiKey} className="flex flex-col gap-2 sm:flex-row">
              <Input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={status?.hasApiKey ? "•••••••••••• (replace saved API key)" : "lin_api_..."}
                aria-label="Linear Personal API Key"
                className="flex-1 font-mono text-xs"
              />
              <Button type="submit" disabled={busy !== null || apiKeyInput.trim().length === 0}>
                {busy === "api-key" ? "Connecting…" : "Save & Connect"}
              </Button>
            </form>
          </TabsContent>

          <TabsContent value="oauth" className="mt-4 space-y-3">
            <p className="text-xs text-muted-foreground">
              Create an OAuth2 application in{" "}
              <UrlLink
                href="https://linear.app/settings/api/applications"
                className="underline underline-offset-2 hover:text-foreground"
              >
                Linear API Applications
              </UrlLink>{" "}
              and register this callback URL:
            </p>
            <div className="flex items-center gap-2">
              <Input
                readOnly
                value={status?.oauthRedirectUri ?? ""}
                aria-label="OAuth Callback URL"
                className="flex-1 bg-muted/40 font-mono text-xs"
              />
              <Button type="button" variant="outline" size="sm" onClick={handleCopyRedirectUri}>
                <Icon name="Copy" className="size-3.5" />
                Copy
              </Button>
            </div>

            <form onSubmit={handleSaveOAuthConfig} className="space-y-2.5">
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  value={oauthClientId}
                  onChange={(e) => setOauthClientId(e.target.value)}
                  placeholder={status?.hasOAuthClient ? "Client ID saved (enter to update)" : "OAuth Client ID"}
                  aria-label="OAuth Client ID"
                  className="font-mono text-xs"
                />
                <Input
                  type="password"
                  value={oauthClientSecret}
                  onChange={(e) => setOauthClientSecret(e.target.value)}
                  placeholder={status?.hasOAuthClient ? "Client Secret saved" : "OAuth Client Secret"}
                  aria-label="OAuth Client Secret"
                  className="font-mono text-xs"
                />
              </div>
              <Input
                value={oauthRedirectOverride}
                onChange={(e) => setOauthRedirectOverride(e.target.value)}
                placeholder="Optional custom Redirect URI override"
                aria-label="Optional Redirect URI override"
                className="font-mono text-xs"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="outline" size="sm" disabled={busy !== null || !oauthClientId.trim()}>
                  {busy === "oauth-save" ? "Saving…" : "Save OAuth Credentials"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy !== null || !status?.hasOAuthClient}
                  onClick={handleStartOAuth}
                >
                  <Icon name="ExternalLink" className="size-3.5" />
                  {status?.hasOAuthToken ? "Reconnect with Linear" : "Sign in with Linear"}
                </Button>
                {status?.hasOAuthToken ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy !== null}
                    onClick={handleDisconnectOAuth}
                    className="text-destructive hover:text-destructive"
                  >
                    Disconnect
                  </Button>
                ) : null}
              </div>
            </form>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
