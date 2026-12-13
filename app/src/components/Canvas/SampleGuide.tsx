import { useEffect, useState, type SyntheticEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui';
import { useScannedElements, useSelectedElement } from '@/context/SelectionContext';
import { DOWNLOAD_URL, trackDemo } from '@/services/desktopApp';
import { advanceGuide, closeGuide, isPageHeading, loadGuide, pageHeading, useSourceTab, type GuideStep } from '@/services/sampleGuide';
import { isSample, openTour } from '@/services/webTour';
import { useTourSnapshotUrl } from '@/services/webTourSnapshot';

const TEXT: Record<Exclude<GuideStep, 'closed'>, { title: string; body: React.ReactNode }> = {
  1: { title: 'Step 1 of 3', body: 'Double-click the big heading, so that only the heading has an outline.' },
  2: { title: 'Step 2 of 3', body: 'Double-click it again until a cursor appears. Type a new heading, then click outside.' },
  3: { title: 'Step 3 of 3', body: <>Select the heading again and open <b>Source</b> at the top right. Your new heading is now in <code>src/pages/index.astro</code>.</> },
  done: { title: 'That is the whole loop', body: 'The canvas writes plain Astro files. They are yours to keep and deploy.' },
};

// The canvas behind takes clicks to select or deselect: the card keeps its own.
const keep = (e: SyntheticEvent) => e.stopPropagation();

/**
 * Web demo: the guided first edit on the sample (services/sampleGuide.ts has the rules). Shown on the live canvas of the
 * visitor's sample only, over its bottom left above the tool bar, once its boot snapshot is gone; × closes it for good
 * and leaves a normal editor.
 */
export function SampleGuide({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  const { tagName, sourceLocation, isEditingText } = useSelectedElement();
  const { scannedElements } = useScannedElements();
  const sourceTab = useSourceTab();
  const [guide, setGuide] = useState(loadGuide);
  // Not while the page boots: its snapshot or checklist card is there until the canvas shows the page.
  const booting = !!useTourSnapshotUrl(projectId, '/') || scannedElements.length === 0;
  const sample = isSample(projectId) && !booting;

  const selectedIsHeading = isPageHeading(tagName, sourceLocation);
  const heading = isEditingText ? null : pageHeading(scannedElements);
  useEffect(() => {
    if (sample) setGuide(advanceGuide({ selectedIsHeading, heading, sourceTab }));
  }, [sample, selectedIsHeading, heading, sourceTab]);

  if (!sample || guide.step === 'closed') return null;
  const text = TEXT[guide.step];
  const close = () => setGuide(closeGuide());
  const tour = () => { void openTour().then(id => navigate(`/editor/${id}`), error => console.error('[tour]', error)); };
  const download = () => { trackDemo('Download clicked', { from: 'guide' }); window.open(DOWNLOAD_URL, '_blank', 'noopener'); };

  return (
    <section aria-label="Guided first edit" data-testid="sample-guide" onClick={keep} onMouseDown={keep} onMouseUp={keep}
      className="absolute bottom-24 left-3 z-30 w-[22rem] max-w-[calc(100%-1.5rem)] rounded-xl border border-stroke bg-bg p-4 text-text shadow-flyout">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-text-muted">{text.title}</p>
          <p className="mt-1 text-sm">{text.body}</p>
        </div>
        <Button variant="ghost" size="sm" iconOnly aria-label="Close the guide" label="×" onClick={close} />
      </div>
      {guide.step === 'done' && (
        <div className="mt-3 flex flex-wrap gap-1">
          <Button variant="primary" size="sm" label="Take the tour" onClick={tour} />
          <Button variant="ghost" size="sm" label="Download Starquix ↗" onClick={download} />
        </div>
      )}
    </section>
  );
}
