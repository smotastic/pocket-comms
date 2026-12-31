import {
  Alert,
  Button,
  IconButton,
  Inline,
  Input,
  SaveStatus,
  Sheet,
  SheetHeader,
  Stack,
  Text,
} from '@smotastic/pocket-design';
import { useReloadHold } from '@smotastic/pocket-design/update';
import { useMutation } from '@tanstack/react-query';

export type NewTokenSheetProps = {
  /** Which token it is, such as "Buddy token m5-desk". */
  readonly title: string;
  readonly token: string;
  /** Where the owner copies it to. */
  readonly hint: string;
  /** Hides the token for good: the caller forgets it. */
  readonly onClose: () => void;
};

/** A token Settings just made, shown this once: the owner copies it and closes the sheet. */
export const NewTokenSheet = ({ title, token, hint, onClose }: NewTokenSheetProps) => {
  // A reload onto a new version would lose the token, such as while the owner pastes it elsewhere.
  useReloadHold(true);
  const copy = useMutation({
    // A page without HTTPS has no clipboard; the call then throws, as a refused copy does.
    mutationFn: () => navigator.clipboard.writeText(token),
    // Offline, a mutation would wait for the network; the clipboard needs none.
    networkMode: 'always',
    // The function holds the token: forget it as soon as the sheet closes.
    gcTime: 0,
  });
  return (
    <Sheet
      open
      label={title}
      bodyLabel="New token"
      onClose={onClose}
      header={
        <SheetHeader title={title}>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </SheetHeader>
      }
    >
      <Stack gap="sm">
        <Text>{hint}</Text>
        <Input label={`${title}, shown once`} readOnly value={token} />
        <Inline gap="xs">
          <Button pending={copy.isPending} pendingLabel="Copying" onClick={() => copy.mutate()}>
            Copy
          </Button>
          {copy.isSuccess ? <SaveStatus state="saved" label="Copied" /> : null}
        </Inline>
        {copy.isError ? (
          <Alert>The browser did not copy the token. Select it and copy it.</Alert>
        ) : null}
      </Stack>
    </Sheet>
  );
};
