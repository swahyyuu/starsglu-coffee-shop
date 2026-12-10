import {
  ActionableErrorBanner,
  type ActionableErrorBannerProps,
} from './ActionableErrorBanner';

export type ErrorBannerProps = ActionableErrorBannerProps;

export function ErrorBanner(props: ErrorBannerProps) {
  return <ActionableErrorBanner {...props} />;
}
