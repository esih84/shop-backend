import { ParseFilePipeBuilder, HttpStatus } from '@nestjs/common';

/**
 * Excel file validation pipe for bulk product import.
 * Only xlsx/xls (and csv if needed) and at most 5 MB. The file is required.
 */
export const excelFileValidationPipe = new ParseFilePipeBuilder()
  .addFileTypeValidator({
    fileType:
      /(spreadsheetml\.sheet|vnd\.ms-excel|application\/octet-stream|text\/csv)$/,
  })
  .addMaxSizeValidator({ maxSize: 5 * 1024 * 1024 }) // 5MB
  .build({
    fileIsRequired: true,
    errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
  });
