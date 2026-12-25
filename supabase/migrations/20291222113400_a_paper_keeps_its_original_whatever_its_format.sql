-- The reader takes e-Fatura XML, EDI, spreadsheets and phone photos, but the
-- bucket that keeps the original refused everything except images and PDF, so
-- those papers were read with no file left to show beside their lines.
-- Nothing a browser would run (html, svg) is added. The bucket stays private.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    update storage.buckets
       set allowed_mime_types = array[
             'image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
             'application/pdf',
             'application/xml', 'text/xml', 'application/zip', 'application/x-zip-compressed',
             'application/edi-x12', 'application/edifact',
             'text/csv', 'text/plain', 'application/vnd.ms-excel',
             'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
           ]
     where id = 'vendor-attachments';
  end if;
end
$$;
