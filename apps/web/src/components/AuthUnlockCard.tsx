import { AlertCircle, Eye, EyeOff, KeyRound, LockOpen } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";

interface AuthUnlockCardProps {
  message: string;
  onUnlock: (token: string) => Promise<void>;
}

export function AuthUnlockCard({ message, onUnlock }: AuthUnlockCardProps) {
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = token.trim();
    if (!trimmed) {
      setError("Enter the server API token.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onUnlock(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to verify API token.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-full items-center justify-center p-6">
      <Card className="w-full max-w-md shadow-lg">
        <form onSubmit={(e) => void handleSubmit(e)}>
          <CardHeader className="items-center text-center">
            <div className="mb-2 flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
              <KeyRound className="size-5" />
            </div>
            <CardTitle>Unlock LoRA Studio</CardTitle>
            <CardDescription>{message}</CardDescription>
          </CardHeader>

          <CardContent className="space-y-3 pt-2">
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" />
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}

            <InputGroup>
              <InputGroupInput
                type={showToken ? "text" : "password"}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="lsr_..."
                className="font-mono text-xs"
                autoComplete="current-password"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                disabled={submitting}
              />
              <InputGroupAddon align="inline-end" className="gap-1.5">
                <Separator orientation="vertical" className="h-4 self-center" />
                <InputGroupButton
                  size="icon-xs"
                  type="button"
                  aria-pressed={showToken}
                  aria-label={showToken ? "Hide token" : "Show token"}
                  onClick={() => setShowToken((prev) => !prev)}
                >
                  {showToken ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </CardContent>

          <CardFooter className="justify-end pt-2">
            <Button type="submit" size="sm" className="w-full" disabled={submitting}>
              {submitting ? <Spinner className="size-3.5" /> : <LockOpen className="size-3.5" />}
              Unlock Studio
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
