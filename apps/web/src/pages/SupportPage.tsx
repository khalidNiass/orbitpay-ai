import { en } from '../locales/en';
import { PlaceholderPage } from '../components/layout/PlaceholderPage';

export function SupportPage() {
  const page = en.pages.support;
  return (
    <PlaceholderPage
      title={page.title}
      description={page.description}
      emptyTitle={page.emptyTitle}
      emptyBody={page.emptyBody}
      actionLabel={page.action}
      actionPath={page.actionPath}
      plannedTitle={page.plannedTitle}
      planned={page.planned}
      icon="help"
      notice={page.notice}
    />
  );
}
