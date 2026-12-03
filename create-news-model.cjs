/**
 * Adds the "News Post" content type (API ID: newsPost) to Contentful.
 * It only CREATES a new model; nothing existing is edited or deleted.
 *
 * Run from the folder that holds this file:
 *   contentful space migration --space-id <YOUR_SPACE_ID> --environment-id Church-Website create-news-model.cjs
 */
module.exports = function (migration) {
  const post = migration.createContentType('newsPost', {
    name: 'News Post',
    description: 'Announcements, news, event recaps, publications, devotionals and blog posts for the News & Updates page.',
    displayField: 'title'
  });

  post.createField('title')
    .name('Title').type('Symbol').required(true)
    .validations([{size: {max: 110}}]);

  post.createField('slug')
    .name('Slug').type('Symbol').required(true)
    .validations([
      {unique: true},
      {regexp: {pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$', flags: null}, message: 'Use lowercase letters, numbers and hyphens only.'}
    ]);

  post.createField('category')
    .name('Category').type('Symbol').required(true)
    .validations([{in: ['Announcement', 'News', 'Event Recap', 'Publication', 'Devotional', 'Blog']}]);

  post.createField('publishDate')
    .name('Publish date').type('Date').required(true);

  post.createField('excerpt')
    .name('Excerpt').type('Text').required(true)
    .validations([{size: {max: 240}}]);

  post.createField('body')
    .name('Body').type('RichText').required(true)
    .validations([
      {enabledMarks: ['bold', 'italic', 'underline']},
      {
        enabledNodeTypes: [
          'heading-2', 'heading-3', 'ordered-list', 'unordered-list', 'hr',
          'blockquote', 'embedded-asset-block', 'hyperlink', 'asset-hyperlink'
        ]
      },
      {nodes: {}}
    ]);

  post.createField('coverImage')
    .name('Cover image').type('Link').linkType('Asset')
    .validations([{linkMimetypeGroup: ['image']}]);

  post.createField('coverImageAlt')
    .name('Cover image description (alt text)').type('Symbol')
    .validations([{size: {max: 140}}]);

  post.createField('author')
    .name('Author').type('Symbol');

  post.createField('featured')
    .name('Pin to top').type('Boolean');

  post.createField('attachment')
    .name('Attachment (PDF, slides, sheet)').type('Link').linkType('Asset')
    .validations([{linkMimetypeGroup: ['pdfdocument', 'presentation', 'spreadsheet']}]);

  post.createField('attachmentLabel')
    .name('Attachment label').type('Symbol');

  post.createField('seoTitle')
    .name('SEO title (optional)').type('Symbol')
    .validations([{size: {max: 60}}]);

  post.createField('seoDescription')
    .name('SEO description (optional)').type('Symbol')
    .validations([{size: {max: 160}}]);

  post.changeFieldControl('slug', 'builtin', 'slugEditor', {
    helpText: 'Becomes the page address: /news/<slug>.html. Do not change it after publishing.'
  });
  post.changeFieldControl('publishDate', 'builtin', 'datePicker', {format: 'dateonly'});
  post.changeFieldControl('excerpt', 'builtin', 'multipleLine', {
    helpText: 'One or two sentences shown on the news list and in search results.'
  });
  post.changeFieldControl('featured', 'builtin', 'boolean', {
    trueLabel: 'Yes, show first',
    falseLabel: 'No'
  });
};