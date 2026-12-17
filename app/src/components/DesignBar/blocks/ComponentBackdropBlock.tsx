// The project's default is local. An artboard override is an undoable
// @sq-backdrop note read only by the component viewer.
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Button, Swatch } from '@/components/ui';
import { useUndoContext } from '@/context/UndoContext';
import { useLocalProjectPath } from '@/hooks/useLocalProjectPath';
import { useLocalScanVersion } from '@/hooks/useLocalPageLayout';
import { readLocalFile, rewriteLocalFile } from '@/utils/localElementSource';
import { HEX, readBackdrop, setBackdrop } from '../../../../../preview-template/src/plugins/sq-backdrop.js';
import { ColorPicker } from '../ColorPicker';
import { ExpandableRow } from '../sections';
import { ARTBOARD_BACKGROUNDS, normalizeHex, setArtboardBackground, useArtboardBackground } from '../../Canvas/componentArtboard';

export function ComponentBackdropBlock({ file, projectId = null }: { file: string; projectId?: string | null }) {
  const defaultColor = useArtboardBackground(projectId) ?? '#ffffff';
  const { takeSnapshot, claimSnapshot } = useUndoContext();
  const scanVersion = useLocalScanVersion(useLocalProjectPath());
  const [color, setColor] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    readLocalFile(file).then((src) => { if (!cancelled) setColor(readBackdrop(src)); }).catch(() => {});
    return () => { cancelled = true; };
  }, [file, scanVersion]);

  const background = color ? normalizeHex(color) : defaultColor;
  const choose = async (hex: string) => {
    if (!HEX.test(hex)) return;
    const value = normalizeHex(hex);
    // Choosing the default again makes this artboard follow future changes.
    const next = value === defaultColor ? null : value;
    if (next === color) return;
    takeSnapshot();
    try {
      await rewriteLocalFile(file, (src) => setBackdrop(src ?? '', next), claimSnapshot());
      setColor(next);
    } catch (err) {
      toast.error(`Could not set the backdrop — ${err instanceof Error ? err.message : 'nothing was changed'}`);
    }
  };

  return (
    <ExpandableRow title="Background" className="mt-2" defaultExpanded>
      <div className="flex flex-col gap-1 px-1 pb-2">
        <ColorPicker
          paletteWidth="trigger"
          value={color ? `bg-[${color}]` : ''} computedHex={background}
          onChange={(_cls, hex) => void choose(hex)}
        />
        {/* Match the field's 1px border and 1.5-unit inset on every row. */}
        <div className="mx-px flex items-center">
          {ARTBOARD_BACKGROUNDS.map(option => (
            <Button
              key={option.label} variant="ghost" size="sm" iconOnly className="size-7 p-1.5"
              title={option.label} aria-label={option.label} icon={<Swatch color={option.color} />}
              aria-pressed={background === option.color} active={background === option.color}
              onClick={() => void choose(option.color)}
            />
          ))}
          {projectId && background !== defaultColor && (
            <Button
              variant="ghost" size="sm" className="ml-auto px-1.5 whitespace-nowrap"
              label="Make default" title="Use as project default"
              onClick={() => setArtboardBackground(projectId, background)}
            />
          )}
        </div>
      </div>
    </ExpandableRow>
  );
}
