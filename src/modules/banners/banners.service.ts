import {
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, LessThanOrEqual, MoreThanOrEqual, IsNull, In } from "typeorm";
import { Banner } from "./entities/banner.entity";
import { CreateBannerDto, UpdateBannerDto } from "./dto/banner.dto";
import { UploadService } from "../upload/upload.service";
import { paginated } from "../../common/dto/paginated-result";
import { StorefrontRevalidateService } from "../../common/services/storefront-revalidate.service";

/** The storefronts' cache tag for every banner position (features/banner/banner-api.ts). */
export const BANNERS_TAG = "banners";

export interface BannerImageFiles {
  image?: Express.Multer.File[];
  mobileImage?: Express.Multer.File[];
}

@Injectable()
export class BannersService {
  constructor(
    @InjectRepository(Banner)
    private readonly bannerRepository: Repository<Banner>,
    private readonly uploadService: UploadService,
    private readonly storefront: StorefrontRevalidateService,
  ) {}

  /**
   * Makes the storefront drop its cached banners, so a change in the panel (an image, the text,
   * the order, the active switch) shows at once instead of after the 5-minute refresh. Not
   * awaited: a storefront that cannot be reached only delays the change, it never fails a save.
   */
  private refreshStorefront(): void {
    void this.storefront.revalidate(BANNERS_TAG);
  }

 async findActive(positions?: string[]): Promise<Banner[]> {
    const where: any = { isActive: true };

    if (positions && positions.length > 0) {
      where.position = In(positions);
    }

    return this.bannerRepository.find({
      where,
      order: {
        order: 'ASC',
        createdAt: 'DESC',
      },
    });
  }

  /** List of all banners (including inactive) with pagination — admin panel */
  async findAllAdmin(page = 1, limit = 20) {
    const [data, total] = await this.bannerRepository.findAndCount({
      order: { order: 'ASC', createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(data, total, page, limit);
  }

  async create(
    dto: CreateBannerDto,
    files?: BannerImageFiles,
  ): Promise<Banner> {
    const banner = this.bannerRepository.create(dto);

    const imageFile = files?.image?.[0];
    if (imageFile) {
      const urls = await this.uploadService.uploadImage(imageFile, "banners");
      banner.imageUrl = urls.large;
    }

    const mobileFile = files?.mobileImage?.[0];
    if (mobileFile) {
      const urls = await this.uploadService.uploadImage(mobileFile, "banners");
      banner.mobileImageUrl = urls.large;
    }

    // The picture is optional; an empty address is stored as "no picture".
    banner.imageUrl = banner.imageUrl?.trim() || null;

    const saved = await this.bannerRepository.save(banner);
    this.refreshStorefront();
    return saved;
  }

  async update(
    id: string,
    dto: UpdateBannerDto,
    files?: BannerImageFiles,
  ): Promise<Banner> {
    const banner = await this.bannerRepository.findOne({ where: { id } });
    if (!banner) throw new NotFoundException("بنر یافت نشد");

    // An empty address sent on purpose removes the picture; a missing one keeps it.
    const { imageUrl, mobileImageUrl, ...rest } = dto;
    const changes: Record<string, unknown> = { ...rest };
    if (imageUrl !== undefined) changes.imageUrl = imageUrl.trim() || null;
    if (mobileImageUrl !== undefined) changes.mobileImageUrl = mobileImageUrl.trim() || null;

    const imageFile = files?.image?.[0];
    if (imageFile) {
      const urls = await this.uploadService.uploadImage(imageFile, "banners");
      changes.imageUrl = urls.large;
    }

    const mobileFile = files?.mobileImage?.[0];
    if (mobileFile) {
      const urls = await this.uploadService.uploadImage(mobileFile, "banners");
      changes.mobileImageUrl = urls.large;
    }

    await this.bannerRepository.update(id, changes);
    this.refreshStorefront();
    return { ...banner, ...changes } as Banner;
  }

  async remove(id: string): Promise<void> {
    await this.bannerRepository.delete(id);
    this.refreshStorefront();
  }
}
