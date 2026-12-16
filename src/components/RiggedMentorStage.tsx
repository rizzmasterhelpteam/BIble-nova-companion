import { useState, type ReactNode } from 'react';
import type { EnvironmentMeta, MentorAction } from '../../shared/types';
import { BiblicalEnvironment } from './BiblicalEnvironment';
import { MentorAvatar } from './MentorAvatar';

const IDLE_REACTIONS: Array<{ action: MentorAction; caption: string }> = [
  { action: 'hero', caption: 'Peace be with you today.' },
  { action: 'approve', caption: 'I am glad you took a quiet moment to pause.' },
  { action: 'open_hand', caption: 'Whenever you are ready, we can walk through Scripture together.' },
  { action: 'thoughtful', caption: 'Every honest question is welcome here.' },
  { action: 'pray', caption: 'Take a slow breath—you do not have to rush.' },
  { action: 'rejoice', caption: 'Goodness and mercy meet us in ordinary moments.' },
];

export interface RiggedMentorStageProps {
  environment: EnvironmentMeta;
  action: MentorAction;
  getAudioRms?: () => number;
  isSpeakingAudio?: boolean;
  animationsEnabled: boolean;
  reducedMotion: boolean;
  interactiveIdle?: boolean;
  speechBubble?: string | null;
  topSlot?: ReactNode;
  bottomSlot?: ReactNode;
  avatarSize?: 'compact' | 'medium' | 'stage';
  minHeightClass?: string;
}

export function RiggedMentorStage({
  environment,
  action,
  getAudioRms,
  isSpeakingAudio = false,
  animationsEnabled,
  reducedMotion,
  interactiveIdle = false,
  speechBubble,
  topSlot,
  bottomSlot,
  avatarSize = 'stage',
  minHeightClass = 'min-h-[340px] sm:min-h-[380px]',
}: RiggedMentorStageProps) {
  const [tapIndex, setTapIndex] = useState<number>(-1);
  const [tapCaption, setTapCaption] = useState<string | null>(null);

  const effectiveAction: MentorAction =
    interactiveIdle && !isSpeakingAudio && tapIndex >= 0
      ? IDLE_REACTIONS[tapIndex].action
      : action;

  const displayedBubble = speechBubble || (interactiveIdle && !isSpeakingAudio ? tapCaption : null);

  const handleTap = () => {
    if (!interactiveIdle || isSpeakingAudio) return;
    const next = (tapIndex + 1) % IDLE_REACTIONS.length;
    setTapIndex(next);
    setTapCaption(IDLE_REACTIONS[next].caption);
  };

  return (
    <div
      className={`relative flex w-full flex-col justify-between overflow-hidden rounded-3xl border border-[#414B39]/80 bg-[#20271E] ${minHeightClass}`}
    >
      <BiblicalEnvironment
        environment={environment}
        animationsEnabled={animationsEnabled}
        reducedMotion={reducedMotion}
      />

      {topSlot && <div className="relative z-20 p-4">{topSlot}</div>}

      <div className="relative z-20 flex flex-1 flex-col items-center justify-end px-4 pt-4">
        {displayedBubble && (
          <div className="mb-3 max-w-xs rounded-2xl border border-[#D4AE68]/45 bg-[#FCF7EA]/95 px-4 py-2.5 text-center shadow-lg backdrop-blur-sm">
            <p className="font-serif text-sm leading-snug text-[#211D15] italic">
              “{displayedBubble}”
            </p>
          </div>
        )}

        <MentorAvatar
          action={effectiveAction}
          getAudioRms={getAudioRms}
          isSpeakingAudio={isSpeakingAudio}
          reducedMotion={reducedMotion}
          interactive={interactiveIdle && !isSpeakingAudio}
          onTapReaction={handleTap}
          size={avatarSize}
        />
      </div>

      {bottomSlot && (
        <div className="relative z-20 bg-gradient-to-t from-[#171C17] via-[#171C17]/85 to-transparent px-4 pb-4 pt-6">
          {bottomSlot}
        </div>
      )}
    </div>
  );
}
