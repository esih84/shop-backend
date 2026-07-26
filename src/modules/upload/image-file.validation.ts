import { ParseFilePipeBuilder, HttpStatus } from '@nestjs/common';

/**
 * Image file validation pipe for uploads inside the modules
 * (product / banner / category). The file is optional; if provided
 * it must be an image and at most 10 MB.
 */
export const imageFileValidationPipe = new ParseFilePipeBuilder()
  .addFileTypeValidator({ fileType: /^image\/(jpeg|png|webp|gif)$/ })
  .addMaxSizeValidator({ maxSize: 10 * 1024 * 1024 }) // 10MB
  .build({
    fileIsRequired: false,
    errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
  });
