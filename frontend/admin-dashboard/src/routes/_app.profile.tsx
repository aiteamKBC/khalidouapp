import { useAdminText } from "@/i18n/admin-text";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { toast } from "sonner";
import { Camera } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/admin/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/admin/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/admin/PageHeader";
import { PasswordInput } from "@/components/ui/password-input";

export const Route = createFileRoute("/_app/profile")({ component: ProfilePage });

function readImage(file: File): Promise<string> {
  if (!file.type.match(/^image\/(png|jpeg|webp)$/) || file.size > 1_500_000) {
    return Promise.reject(new Error("Choose a PNG, JPEG, or WebP image smaller than 1.5 MB."));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the image."));
    reader.readAsDataURL(file);
  });
}

function ProfilePage() {
  const tx = useAdminText();
  const navigate = useNavigate();
  const { user, updateProfile, changePassword, logout } = useAuth();
  const [name, setName] = useState(user?.name ?? "");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user?.avatarUrl ?? null);
  const [saving, setSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);

  async function onImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      setAvatarUrl(await readImage(file));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Invalid image."));
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      await updateProfile({ name, avatarUrl });
      toast.success(tx("Profile updated"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Could not update profile."));
    } finally {
      setSaving(false);
    }
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (newPassword.length < 8) {
      toast.error(tx("The new password must be at least 8 characters."));
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error(tx("The new passwords do not match."));
      return;
    }
    setChangingPassword(true);
    try {
      await changePassword(currentPassword, newPassword);
      await logout();
      toast.success(tx("Password changed. Sign in again with your new password."));
      await navigate({ to: "/login", search: { resetToken: undefined } });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Could not change password."));
    } finally {
      setChangingPassword(false);
    }
  }

  return (
    <div className="studio-page-narrow space-y-6">
      <PageHeader
        title={tx("My Profile")}
        description={tx("Update your identity and account security.")}
      />
      <Card className="overflow-hidden border-primary/10">
        <div className="h-24 bg-gradient-to-r from-[#211b48] via-[#4b1d52] to-[#e5185d]" />
        <CardHeader>
          <CardTitle>{tx("Profile details")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form className="space-y-5" onSubmit={save}>
            <div className="-mt-16 flex flex-col items-start gap-4 sm:flex-row sm:items-end">
              <Avatar className="h-24 w-24 border-4 border-card shadow-xl">
                <AvatarImage src={avatarUrl ?? undefined} />
                <AvatarFallback>{name.slice(0, 2).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="mb-1 flex gap-2">
                <Button type="button" variant="outline" asChild>
                  <label className="cursor-pointer">
                    <Camera className="mr-2 h-4 w-4" />
                    {tx("Choose photo")}
                    <input
                      className="hidden"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={onImage}
                    />
                  </label>
                </Button>
                {avatarUrl && (
                  <Button type="button" variant="ghost" onClick={() => setAvatarUrl(null)}>
                    {tx("Remove")}
                  </Button>
                )}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="profile-name">{tx("Name")}</Label>
              <Input
                id="profile-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label>{tx("Email")}</Label>
              <Input value={user?.email ?? ""} disabled />
            </div>
            <Button disabled={saving}>{saving ? tx("Saving...") : tx("Save profile")}</Button>
          </form>
        </CardContent>
      </Card>
      <Card className="border-primary/10">
        <CardHeader>
          <CardTitle>{tx("Change password")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={savePassword}>
            <div className="space-y-1.5">
              <Label htmlFor="current-password">{tx("Current password")}</Label>
              <PasswordInput
                id="current-password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-password">{tx("New password")}</Label>
              <PasswordInput
                id="new-password"
                autoComplete="new-password"
                minLength={8}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-password">{tx("Confirm new password")}</Label>
              <PasswordInput
                id="confirm-password"
                autoComplete="new-password"
                minLength={8}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
              />
            </div>
            <Button disabled={changingPassword}>
              {changingPassword ? tx("Changing...") : tx("Change password")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
