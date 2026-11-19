-- Already applied on Circles (20261027162915 circles_app_fk_child_indexes_20261027).
-- Historical copy. Do not execute again.
-- The four child tables were empty, so these builds used ordinary CREATE INDEX.

CREATE INDEX messages_author_idx ON circles_app.messages USING btree ("authorId");
CREATE INDEX comments_author_idx ON circles_app.comments USING btree ("authorId");
CREATE INDEX reports_reporter_idx ON circles_app.reports USING btree ("reporterId");
CREATE INDEX moderation_cases_subject_user_idx ON circles_app."moderationCases" USING btree ("subjectUserId");
